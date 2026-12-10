import { BadRequestException } from '@nestjs/common';
import { RegistrosIngresosService } from './registros-ingreso.service';

/** Varias personas en un mismo vehículo: cada acompañante queda ligado a la patente y al registro principal. */
describe('RegistrosIngresosService: acompañantes en el mismo vehículo', () => {
  const guardia = { id: 3, nombre: 'Guardia Uno' };
  const turno = { id: 10, id_porteria: 2, guardia };

  const principal = (extra: Record<string, any> = {}) => ({
    id: 50,
    condominio_id: 7,
    nombre: 'Juan Pérez',
    rut: '12345678-5',
    patente: 'ABCD12',
    tipoVehiculo: 'auto',
    autorizadoPor: 'Dueña Casa 4',
    lugarDestino: 'Casa 4',
    tipoVisita: 'visita',
    id_porteria: 2,
    idRegistroPrincipal: null,
    fechaHoraIngreso: new Date('2026-12-09T15:00:00'),
    fechaHoraSalida: null,
    ...extra,
  });

  const armar = (opts: { registros?: any[]; yaIngresados?: number } = {}) => {
    const guardados: any[] = [];
    const repo: any = {
      query: jest.fn().mockResolvedValue([]),
      create: jest.fn((x: any) => ({ ...x })),
      save: jest.fn(async (x: any) => {
        const lista = Array.isArray(x) ? x : [x];
        lista.forEach((e, i) => {
          e.id = e.id ?? 100 + guardados.length + i;
        });
        guardados.push(...lista);
        return x;
      }),
      count: jest.fn().mockResolvedValue(opts.yaIngresados ?? 0),
      find: jest.fn(async () => guardados.filter((g) => g.idRegistroPrincipal)),
      findOne: jest.fn(async ({ where }: any) => {
        const todos = [...(opts.registros ?? []), ...guardados];
        return todos.find((r) => r.id === where.id) ?? null;
      }),
      update: jest.fn().mockResolvedValue({}),
      manager: {
        transaction: jest.fn(async (fn: any) =>
          fn({
            save: jest.fn(async (x: any) => repo.save(x)),
          }),
        ),
      },
    };
    const turnos: any = { findOne: jest.fn().mockResolvedValue(turno) };
    const gateway: any = {
      emitirNuevoRegistro: jest.fn(),
      emitirAlertaDelivery: jest.fn(),
    };
    const kafka: any = { emit: jest.fn(() => ({ subscribe: jest.fn() })) };
    const service = new RegistrosIngresosService(
      repo,
      {} as any,
      turnos,
      gateway,
      kafka,
    );
    return { service, repo, gateway, guardados };
  };

  it('al registrar el ingreso, cada acompañante hereda patente, destino y portería y queda ligado al principal', async () => {
    const { service, repo, guardados, gateway } = armar();
    await service.create(
      {
        autorizado_por: 'Dueña Casa 4',
        lugar_destino: 'Casa 4',
        tipo_visita: 'visita',
        nombre: 'Juan Pérez',
        patente: 'ABCD12',
        tipo_vehiculo: 'auto',
        acompanantes: [
          { nombre: ' María Gómez ', rut: '11.111.111-1' },
          { nombre: 'Pedro' },
        ],
      } as any,
      3,
      7,
    );
    expect(repo.manager.transaction).toHaveBeenCalledTimes(1);
    const extras = guardados.filter((g) => g.idRegistroPrincipal);
    expect(extras).toHaveLength(2);
    expect(extras[0]).toMatchObject({
      nombre: 'María Gómez',
      rut: '11111111-1',
      patente: 'ABCD12',
      tipoVehiculo: 'auto',
      lugarDestino: 'Casa 4',
      id_porteria: 2,
      tipoVisita: 'visita',
    });
    expect(extras[1].rut).toBeNull();
    expect(new Set(extras.map((e) => e.idRegistroPrincipal)).size).toBe(1);
    // principal + 2 acompañantes avisados en tiempo real
    expect(gateway.emitirNuevoRegistro).toHaveBeenCalledTimes(3);
  });

  it('sin acompañantes el registro se guarda como siempre (sin transacción)', async () => {
    const { service, repo } = armar();
    await service.create(
      {
        autorizado_por: 'X',
        lugar_destino: 'Casa 1',
        tipo_visita: 'visita',
      } as any,
      3,
      7,
    );
    expect(repo.manager.transaction).not.toHaveBeenCalled();
  });

  it('agregarAcompanantes suma a la persona al registro principal con su hora de ingreso', async () => {
    const p = principal();
    const { service, guardados } = armar({ registros: [p] });
    const r = await service.agregarAcompanantes(
      50,
      [{ nombre: 'Ana Soto' }],
      3,
      7,
    );
    expect(r).toHaveLength(1);
    expect(guardados[0]).toMatchObject({
      nombre: 'Ana Soto',
      patente: 'ABCD12',
      idRegistroPrincipal: 50,
      fechaHoraIngreso: p.fechaHoraIngreso,
      id_porteria: 2,
    });
  });

  it('si se indica el registro de un acompañante, se suma al principal', async () => {
    const p = principal();
    const acomp = principal({
      id: 51,
      nombre: 'Otro',
      idRegistroPrincipal: 50,
    });
    const { service, guardados } = armar({ registros: [p, acomp] });
    await service.agregarAcompanantes(51, [{ nombre: 'Ana Soto' }], 3, 7);
    expect(guardados[0].idRegistroPrincipal).toBe(50);
  });

  it('no permite agregar personas cuando el vehículo ya salió', async () => {
    const { service } = armar({
      registros: [principal({ fechaHoraSalida: new Date() })],
    });
    await expect(
      service.agregarAcompanantes(50, [{ nombre: 'Ana Soto' }], 3, 7),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('respeta el máximo de acompañantes por vehículo', async () => {
    const { service } = armar({ registros: [principal()], yaIngresados: 10 });
    await expect(
      service.agregarAcompanantes(50, [{ nombre: 'Ana Soto' }], 3, 7),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('la salida del registro principal cierra también a sus acompañantes', async () => {
    const { service, repo } = armar({ registros: [principal()] });
    await service.registrarSalida(50, 7);
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls[0][0]).toMatchObject({
      idRegistroPrincipal: 50,
      condominio_id: 7,
    });
  });

  it('la salida de un acompañante no toca a los demás', async () => {
    const { service, repo } = armar({
      registros: [principal({ id: 51, idRegistroPrincipal: 50 })],
    });
    await service.registrarSalida(51, 7);
    expect(repo.update).not.toHaveBeenCalled();
  });
});
