import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AutorizacionQRService,
  estadoAutorizacion,
} from './autorizacion_qr.service';

describe('AutorizacionQRService - aislamiento por condominio', () => {
  const kafka: any = { emit: jest.fn() };
  const repo: any = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn((x) => ({ id: 1, fecha_hora: new Date(), ...x })),
    update: jest.fn(),
    query: jest.fn(),
  };
  const usuariosRepo: any = {
    findOne: jest.fn(async ({ where }) => ({
      id: where.id,
      nombre: 'U' + where.id,
    })),
  };
  const registros: any = {
    registrarIngresoQr: jest.fn(async (d: any) =>
      d.personas.map((_: any, i: number) => ({ id: i + 1 })),
    ),
    // validarQR exige turno activo del guardia antes de confirmar; por defecto lo tiene.
    exigirTurnoActivo: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AutorizacionQRService(
    repo,
    usuariosRepo,
    kafka,
    registros,
  );
  const guardia = { id: 10, rol: 'guardia', id_guardia: 55 };
  const locatario = { id: 20, rol: 'locatario' };
  const admin = { id: 30, rol: 'administrador' };

  beforeEach(() => {
    jest.clearAllMocks();
    repo.query.mockResolvedValue([{ '?column?': 1 }]);
  });

  it('validarQR busca el código solo dentro del condominio del guardia', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(
      service.validarQR({ codigo_qr: 'QR-B' } as any, guardia, 1),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne.mock.calls[0][0].where).toEqual({
      codigo_qr: 'QR-B',
      condominio_id: 1,
    });
  });

  it('validarQR usa el id_guardia del token, ignorando el del body', async () => {
    repo.findOne.mockResolvedValue({
      id: 5,
      codigo_qr: 'QR',
      nombre_visita: 'V',
      usuario: { nombre: 'X' },
    });
    repo.update.mockResolvedValue({ affected: 1 });
    await service.validarQR({ codigo_qr: 'QR', id_guardia: 999 }, guardia, 1);
    const evento = kafka.emit.mock.calls[0][1];
    expect(evento.id_guardia).toBe(55);
    expect(evento.condominio_id).toBe(1);
    expect(evento.tipo_visita).toBe('visita'); // el front solo envía codigo_qr
    // El turno se exige para el guardia del token, no para el del body.
    expect(registros.exigirTurnoActivo).toHaveBeenCalledWith(55, 1);
  });

  it('validarQR: el segundo escaneo simultáneo (UPDATE sin filas) se rechaza como ya usado', async () => {
    repo.findOne.mockResolvedValue({
      id: 5,
      codigo_qr: 'QR',
      nombre_visita: 'V',
    });
    repo.update.mockResolvedValue({ affected: 0 });
    const intento = service.validarQR({ codigo_qr: 'QR' }, guardia, 1);
    await expect(intento).rejects.toBeInstanceOf(ConflictException);
    await expect(intento).rejects.toThrow('ya fue utilizado');
    expect(repo.update.mock.calls[0][0]).toEqual({
      id: 5,
      condominio_id: 1,
      usado: false,
    });
  });

  it('validarQR: un administrador no puede indicar un guardia de otro condominio', async () => {
    repo.query.mockResolvedValue([]);
    await expect(
      service.validarQR({ codigo_qr: 'QR', id_guardia: 77 } as any, admin, 1),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('crear: sin codigo_qr el servidor genera uno aleatorio y distinto cada vez', async () => {
    const a: any = await service.crear({ nombre_visita: 'V' }, locatario, 1);
    const b: any = await service.crear({ nombre_visita: 'V' }, locatario, 1);
    expect(a.codigo_qr).toMatch(/^QR-[0-9A-F]{10}$/);
    expect(a.codigo_qr).not.toBe(b.codigo_qr);
  });

  it('crear: un locatario no puede atribuir la autorización a otro usuario', async () => {
    const r: any = await service.crear(
      { codigo_qr: 'Q', nombre_visita: 'V', id_usuario: 999 },
      locatario,
      1,
    );
    expect(usuariosRepo.findOne.mock.calls[0][0].where.id).toBe(20);
    expect(r.condominio_id).toBe(1);
  });

  it('crear: un administrador no puede usar un usuario de otro condominio', async () => {
    repo.query.mockResolvedValue([]);
    await expect(
      service.crear(
        { codigo_qr: 'Q', nombre_visita: 'V', id_usuario: 999 } as any,
        admin,
        1,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('crear: código duplicado responde 409 en vez de error interno', async () => {
    repo.save.mockRejectedValueOnce({ code: '23505' });
    await expect(
      service.crear({ codigo_qr: 'Q', nombre_visita: 'V' } as any, admin, 1),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('findAll y findByUsuario filtran por condominio', async () => {
    repo.find.mockResolvedValue([]);
    await service.findAll(4);
    expect(repo.find.mock.calls[0][0].where).toEqual({ condominio_id: 4 });
    await service.findByUsuario(20, 4);
    expect(repo.find.mock.calls[1][0].where).toEqual({
      usuario: { id: 20 },
      condominio_id: 4,
    });
  });

  it('findByUsuario de un usuario ajeno al condominio responde 404', async () => {
    repo.query.mockResolvedValue([]);
    await expect(service.findByUsuario(20, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  describe('acompañantes (varias personas con un mismo QR)', () => {
    it('crear: guarda a los acompañantes en un solo INSERT y los devuelve', async () => {
      repo.query.mockResolvedValue([
        { id: 1, nombre: 'Ana Soto', rut: null },
        { id: 2, nombre: 'Luis Soto', rut: '12345678-9' },
      ]);
      const r: any = await service.crear(
        {
          nombre_visita: 'Pedro Soto',
          acompanantes: [
            { nombre: 'Ana Soto' },
            { nombre: ' Luis Soto ', rut: '12.345.678-9' },
          ],
        },
        locatario,
        1,
      );
      expect(repo.query).toHaveBeenCalledTimes(2); // 1) destino de la casa  2) INSERT
      const [sql, valores] = repo.query.mock.calls[1];
      expect(sql).toContain('INSERT INTO autorizacion_qr_acompanantes');
      expect(valores).toEqual([
        1,
        1,
        'Ana Soto',
        null,
        'Luis Soto',
        '12345678-9',
      ]);
      expect(r.acompanantes).toHaveLength(2);
    });

    it('crear: si fallan los acompañantes no queda el QR a medias', async () => {
      repo.query
        .mockResolvedValueOnce([{ direccion: 'Casa 1' }])
        .mockRejectedValueOnce(new Error('boom'));
      repo.delete = jest.fn();
      await expect(
        service.crear(
          {
            nombre_visita: 'Pedro',
            acompanantes: [{ nombre: 'Ana Soto' }],
          } as any,
          locatario,
          1,
        ),
      ).rejects.toThrow('boom');
      expect(repo.delete).toHaveBeenCalledWith({ id: 1, condominio_id: 1 });
    });

    it('un locatario no puede tocar las visitas de la autorización de otro', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 99 },
      });
      await expect(
        service.agregarAcompanante(5, { nombre: 'Ana Soto' }, locatario, 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('no se pueden cambiar las visitas de un QR ya usado', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: true,
        usuario: { id: 20 },
      });
      await expect(
        service.quitarAcompanante(5, 1, locatario, 1),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('agregar: respeta el tope (el INSERT condicionado no devuelve filas)', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.query.mockResolvedValue([]);
      await expect(
        service.agregarAcompanante(5, { nombre: 'Ana Soto' }, locatario, 1),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('editar y quitar: acompañante inexistente responde 404', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.query.mockResolvedValue([]);
      await expect(
        service.actualizarAcompanante(
          5,
          8,
          { nombre: 'Nuevo Nombre' },
          locatario,
          1,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.quitarAcompanante(5, 8, locatario, 1),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('validarQR: el evento al guardia incluye a los acompañantes', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'V',
      });
      repo.update.mockResolvedValue({ affected: 1 });
      repo.query.mockResolvedValue([{ id: 1, nombre: 'Ana Soto', rut: null }]);
      const r: any = await service.validarQR({ codigo_qr: 'QR' }, guardia, 1);
      expect(kafka.emit.mock.calls[0][1].acompanantes).toEqual([
        { nombre: 'Ana Soto', rut: null },
      ]);
      expect(r.acompanantes).toHaveLength(1);
    });
  });

  describe('horario de llegada y edición', () => {
    const en = (horas: number) =>
      new Date(Date.now() + horas * 3_600_000).toISOString();

    it('crear: con solo la hora de inicio, la ventana dura 3 horas', async () => {
      repo.query.mockResolvedValueOnce([{ direccion: 'Casa 1' }]);
      const desde = en(20);
      const r: any = await service.crear(
        { nombre_visita: 'Pedro', llegada_desde: desde },
        locatario,
        1,
      );
      expect(new Date(r.llegada_desde).toISOString()).toBe(desde);
      expect(r.llegada_hasta.getTime() - r.llegada_desde.getTime()).toBe(
        3 * 3_600_000,
      );
    });

    it('crear: rechaza programar con más de 24 horas de anticipación', async () => {
      await expect(
        service.crear(
          { nombre_visita: 'Pedro', llegada_desde: en(30) } as any,
          locatario,
          1,
        ),
      ).rejects.toThrow(/24 horas de anticipación/);
    });

    it('crear: rechaza un horario que termina antes de empezar o que ya pasó', async () => {
      await expect(
        service.crear(
          {
            nombre_visita: 'Pedro',
            llegada_desde: en(5),
            llegada_hasta: en(4),
          } as any,
          locatario,
          1,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.crear(
          {
            nombre_visita: 'Pedro',
            llegada_desde: en(-5),
            llegada_hasta: en(-4),
          } as any,
          locatario,
          1,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('validarQR: antes o después del horario se rechaza y el QR no se marca como usado', async () => {
      for (const [desde, hasta] of [
        [en(2), en(4)],
        [en(-4), en(-2)],
      ]) {
        repo.findOne.mockResolvedValue({
          id: 5,
          codigo_qr: 'QR',
          llegada_desde: new Date(desde),
          llegada_hasta: new Date(hasta),
        });
        await expect(
          service.validarQR({ codigo_qr: 'QR' } as any, guardia, 1),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('validarQR: dentro del horario (o sin horario) deja pasar', async () => {
      repo.update.mockResolvedValue({ affected: 1 });
      repo.query.mockResolvedValue([]);
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        llegada_desde: new Date(en(-1)),
        llegada_hasta: new Date(en(1)),
      });
      const r: any = await service.validarQR({ codigo_qr: 'QR' }, guardia, 1);
      expect(r.ok).toBe(true);
    });

    it('actualizar: un locatario no edita la de otro ni una ya usada', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 99 },
      });
      await expect(
        service.actualizar(5, { nombre_visita: 'Nuevo' }, locatario, 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: true,
        usuario: { id: 20 },
      });
      await expect(
        service.actualizar(5, { nombre_visita: 'Nuevo' }, locatario, 1),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('actualizar: el UPDATE exige usado = false y limpia los datos vaciados', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.update.mockResolvedValue({ affected: 1 });
      await service.actualizar(
        5,
        { nombre_visita: ' Nuevo Nombre ', rut: '', patente: 'ab-cd12' },
        locatario,
        1,
      );
      expect(repo.update).toHaveBeenCalledWith(
        { id: 5, condominio_id: 1, usado: false },
        { nombre_visita: 'Nuevo Nombre', rut: null, patente: 'ABCD12' },
      );
    });

    it('actualizar: si el guardia la escaneó justo antes, responde 409', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.update.mockResolvedValue({ affected: 0 });
      await expect(
        service.actualizar(5, { nombre_visita: 'Nuevo Nombre' }, locatario, 1),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('consulta previa del guardia', () => {
    const en = (h: number) => new Date(Date.now() + h * 3_600_000);

    it('consultarQR muestra a todas las personas y NO usa el código', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'Pedro',
        usado: false,
        usuario: { nombre: 'Luis' },
      });
      repo.query.mockResolvedValue([
        { id: 1, nombre: 'Ana Soto', rut: null },
        { id: 2, nombre: 'Juan Paz', rut: '11111111-1' },
      ]);
      const r: any = await service.consultarQR('QR', 1);
      expect(r.total_personas).toBe(3);
      expect(r.acompanantes).toHaveLength(2);
      expect(r.puede_ingresar).toBe(true);
      expect(repo.update).not.toHaveBeenCalled();
      expect(kafka.emit).not.toHaveBeenCalled();
      expect(repo.findOne.mock.calls[0][0].where).toEqual({
        codigo_qr: 'QR',
        condominio_id: 1,
      });
    });

    it('consultarQR: usado o fuera de horario no puede ingresar y explica por qué', async () => {
      repo.query.mockResolvedValue([]);
      repo.findOne.mockResolvedValue({ id: 5, codigo_qr: 'QR', usado: true });
      let r: any = await service.consultarQR('QR', 1);
      expect(r.puede_ingresar).toBe(false);
      expect(r.aviso).toMatch(/ya fue utilizado/);

      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        usado: false,
        llegada_desde: en(2),
        llegada_hasta: en(4),
      });
      r = await service.consultarQR('QR', 1);
      expect(r.estado_horario).toBe('antes');
      expect(r.puede_ingresar).toBe(false);
      expect(r.aviso).toMatch(/Todavía no es la hora/);
    });

    it('consultarQR: código inexistente o de otro condominio responde 404', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.consultarQR('X', 1)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('programadasHoy filtra por condominio, sin usar y por día del condominio', async () => {
      repo.query.mockResolvedValue([
        {
          id: 1,
          llegada_desde: en(-1),
          llegada_hasta: en(1),
          total_personas: 2,
        },
        {
          id: 2,
          llegada_desde: en(3),
          llegada_hasta: en(5),
          total_personas: 1,
        },
      ]);
      const r: any[] = await service.programadasHoy(1);
      expect(repo.query.mock.calls[0][1][0]).toBe(1);
      expect(repo.query.mock.calls[0][0]).toMatch(/usado = FALSE/);
      expect(r.map((x) => x.estado_horario)).toEqual(['dentro', 'antes']);
    });
  });

  describe('vencimiento por día', () => {
    const dias = (n: number) => new Date(Date.now() + n * 86_400_000);

    it('usado = ingreso; pasado el día sin uso = no_ingreso; hoy o futuro = pendiente', () => {
      expect(estadoAutorizacion({ usado: true, llegada_hasta: dias(-3) })).toBe(
        'ingreso',
      );
      expect(
        estadoAutorizacion({
          usado: false,
          llegada_desde: dias(-3),
          llegada_hasta: dias(-3),
        }),
      ).toBe('no_ingreso');
      expect(
        estadoAutorizacion({ usado: false, llegada_desde: dias(-3) }),
      ).toBe('no_ingreso');
      expect(
        estadoAutorizacion({
          usado: false,
          llegada_desde: dias(2),
          llegada_hasta: dias(2),
        }),
      ).toBe('pendiente');
      expect(
        estadoAutorizacion({
          usado: false,
          llegada_desde: new Date(Date.now() - 60_000),
          llegada_hasta: new Date(Date.now() + 60_000),
        }),
      ).toBe('pendiente');
    });

    it('un QR sin horario no vence', () => {
      expect(estadoAutorizacion({ usado: false })).toBe('pendiente');
    });

    it('los listados incluyen el estado calculado', async () => {
      repo.find.mockResolvedValue([
        {
          id: 1,
          usado: false,
          llegada_desde: dias(-2),
          llegada_hasta: dias(-2),
        },
        { id: 2, usado: true },
      ]);
      repo.query.mockResolvedValue([{ '?column?': 1 }]);
      const r: any[] = await service.findAll(1);
      expect(r.map((x) => x.estado)).toEqual(['no_ingreso', 'ingreso']);
    });
  });

  describe('eliminar visita programada', () => {
    it('elimina la suya sin usar, exigiendo usado = false en el DELETE', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.delete = jest.fn().mockResolvedValue({ affected: 1 });
      await expect(service.eliminar(5, locatario, 1)).resolves.toEqual({
        ok: true,
      });
      expect(repo.delete).toHaveBeenCalledWith({
        id: 5,
        condominio_id: 1,
        usado: false,
      });
    });

    it('no elimina la de otro locatario ni una ya usada', async () => {
      repo.delete = jest.fn();
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 99 },
      });
      await expect(service.eliminar(5, locatario, 1)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: true,
        usuario: { id: 20 },
      });
      await expect(service.eliminar(5, locatario, 1)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it('si el guardia la usó justo antes, responde 409 y no borra', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        usado: false,
        usuario: { id: 20 },
      });
      repo.delete = jest.fn().mockResolvedValue({ affected: 0 });
      await expect(service.eliminar(5, locatario, 1)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('confirmar ingreso con QR guarda el ingreso en la base de datos', () => {
    it('registra a la persona principal y a todos los acompañantes con el guardia del token', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'Felipe',
        rut: '11111111-1',
        patente: 'HGGT56',
        tipo_vehiculo: 'auto',
        lugar_destino: 'Casa 1',
        tipo_visita: 'visita',
        usuario: { nombre: 'Luis' },
      });
      repo.update.mockResolvedValue({ affected: 1 });
      repo.query.mockResolvedValue([
        { id: 1, nombre: 'Ana Soto', rut: null },
        { id: 2, nombre: 'Juan Paz', rut: '22222222-2' },
      ]);
      const r: any = await service.validarQR({ codigo_qr: 'QR' }, guardia, 1);
      const arg = registros.registrarIngresoQr.mock.calls[0][0];
      expect(arg.idGuardia).toBe(55);
      expect(arg.idAutorizacion).toBe(5);
      expect(arg.autorizadoPor).toBe('Luis');
      expect(arg.patente).toBe('HGGT56');
      expect(arg.personas.map((p: any) => p.nombre)).toEqual([
        'Felipe',
        'Ana Soto',
        'Juan Paz',
      ]);
      expect(registros.registrarIngresoQr.mock.calls[0][1]).toBe(1);
      expect(r.ingresos_registrados).toBe(3);
    });

    it('si no se puede guardar el ingreso, el código vuelve a quedar sin usar', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'V',
      });
      repo.update.mockResolvedValue({ affected: 1 });
      repo.query.mockResolvedValue([]);
      registros.registrarIngresoQr.mockRejectedValueOnce(new Error('bd caída'));
      await expect(
        service.validarQR({ codigo_qr: 'QR' } as any, guardia, 1),
      ).rejects.toThrow(/sigue sin usar/);
      expect(repo.update).toHaveBeenLastCalledWith(
        { id: 5, condominio_id: 1 },
        { usado: false },
      );
    });

    it('un administrador sin guardia no puede confirmar (no habría quién registre el ingreso)', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'V',
      });
      await expect(
        service.validarQR({ codigo_qr: 'QR' } as any, admin, 1),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.update).not.toHaveBeenCalled();
    });
  });

  describe('turno activo del guardia', () => {
    it('validarQR: sin turno activo no se confirma, el QR no se marca como usado y no se registra ingreso', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'V',
      });
      registros.exigirTurnoActivo.mockRejectedValueOnce(
        new ForbiddenException(
          'Debes iniciar tu turno para registrar ingresos.',
        ),
      );
      await expect(
        service.validarQR({ codigo_qr: 'QR' } as any, guardia, 1),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(registros.exigirTurnoActivo).toHaveBeenCalledWith(55, 1);
      expect(repo.update).not.toHaveBeenCalled();
      expect(registros.registrarIngresoQr).not.toHaveBeenCalled();
      expect(kafka.emit).not.toHaveBeenCalled();
    });

    it('validarQR: un administrador sin guardia falla por falta de guardia antes de revisar el turno', async () => {
      repo.findOne.mockResolvedValue({
        id: 5,
        codigo_qr: 'QR',
        nombre_visita: 'V',
      });
      await expect(
        service.validarQR({ codigo_qr: 'QR' } as any, admin, 1),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(registros.exigirTurnoActivo).not.toHaveBeenCalled();
    });
  });
});
