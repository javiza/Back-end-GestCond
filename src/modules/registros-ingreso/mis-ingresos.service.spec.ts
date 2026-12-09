import { Brackets } from 'typeorm';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MisIngresosService } from './mis-ingresos.service';

const casa = { id: 3, direccion: 'Los Lirios 123' };

function crear(yo: any, registros: any[] = []) {
  const condiciones: string[] = [];
  const consulta: any = {};
  for (const m of [
    'leftJoinAndSelect',
    'leftJoin',
    'where',
    'orderBy',
    'addOrderBy',
    'take',
  ]) {
    consulta[m] = jest.fn(() => consulta);
  }
  const filtros: [string, any][] = [];
  consulta.andWhere = jest.fn((b: Brackets | string, p?: any) => {
    if (typeof b === 'string') {
      filtros.push([b, p]);
      return consulta;
    }
    const o: any = {
      where: (c: string) => (condiciones.push(c), o),
      orWhere: (c: string) => (condiciones.push(c), o),
    };
    b.whereFactory(o);
    return consulta;
  });
  consulta.getManyAndCount = jest
    .fn()
    .mockResolvedValue([registros, registros.length]);
  const ingresosRepo: any = { createQueryBuilder: jest.fn(() => consulta) };
  const residentesRepo: any = { findOne: jest.fn().mockResolvedValue(yo) };
  const service = new MisIngresosService(ingresosRepo, residentesRepo);
  return { service, consulta, condiciones, filtros, residentesRepo };
}

describe('MisIngresosService', () => {
  it('filtra por el condominio y el residente activo de la sesión', async () => {
    const t = crear({ casa, es_dueno: true });
    await t.service.listar(9, 5);
    expect(t.residentesRepo.findOne.mock.calls[0][0].where).toEqual({
      usuario: { id: 9 },
      condominio_id: 5,
      activo: true,
    });
    expect(t.consulta.where.mock.calls[0][1]).toEqual({ condominioId: 5 });
    expect(t.consulta.take).toHaveBeenCalledWith(5);
    expect(t.filtros).toHaveLength(0);
  });

  it('permite ver hasta 10 y filtra por texto, fecha, hora y tipo', async () => {
    const t = crear({ casa, es_dueno: false });
    await t.service.listar(9, 5, {
      limite: 10,
      texto: '  María 15.555.555-5 100% ',
      fecha: '2026-11-28',
      desde: '08:00',
      hasta: '12:00',
      tipo_visita: 'delivery',
    });
    expect(t.consulta.take).toHaveBeenCalledWith(10);
    expect(t.filtros.map(([, p]) => Object.values(p)[0])).toEqual([
      '%maria%',
      '%15555555-5%',
      '%100\\%%',
      '2026-11-28',
      '08:00',
      '12:00',
      'delivery',
    ]);
    // La búsqueda no amplía lo que puede ver quien no es dueño
    expect(t.condiciones).toEqual(['u.id = :idUsuario']);
  });

  it('admite un rango de horas que pasa la medianoche', async () => {
    const t = crear({ casa, es_dueno: true });
    await t.service.listar(9, 5, { desde: '22:00', hasta: '06:00' });
    expect(t.filtros).toHaveLength(1);
    expect(t.filtros[0][0]).toContain(' OR ');
  });

  it('el dueño ve los ingresos de su casa', async () => {
    const t = crear({ casa, es_dueno: true });
    await expect(t.service.listar(9, 5)).resolves.toMatchObject({
      alcance: 'casa',
    });
    expect(t.condiciones).toHaveLength(3);
  });

  it('quien no es dueño solo ve las visitas que autorizó', async () => {
    const t = crear({ casa, es_dueno: false });
    await expect(t.service.listar(9, 5)).resolves.toMatchObject({
      alcance: 'propios',
    });
    expect(t.condiciones).toEqual(['u.id = :idUsuario']);
  });

  it('rechaza a quien no es residente activo o no tiene casa', async () => {
    await expect(crear(null).service.listar(9, 5)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(crear({ casa: null }).service.listar(9, 5)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('entrega entrada, salida y datos de la visita sin exponer cuentas', async () => {
    const t = crear({ casa, es_dueno: true }, [
      {
        id: 1,
        nombre: 'Juan',
        tipoVisita: 'visita',
        lugarDestino: casa.direccion,
        autorizadoPor: 'Ana',
        fechaHoraIngreso: new Date('2026-11-01T10:00:00Z'),
        fechaHoraSalida: null,
        guardia: { nombre: 'Pedro', rut: '9-9' },
        autorizacionQR: { motivo: 'Cena', codigo_qr: 'QR-1' },
      },
    ]);
    const r = await t.service.listar(9, 5);
    expect(r.ingresos[0]).toMatchObject({
      guardia: 'Pedro',
      motivo: 'Cena',
      con_qr: true,
      fecha_hora_salida: null,
    });
    expect(JSON.stringify(r)).not.toMatch(/9-9|QR-1/);
  });
});
