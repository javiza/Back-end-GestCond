import { ConflictException } from '@nestjs/common';
import { TurnosService } from './turnos.service';

/**
 * Un guardia asignado a otra portería puede ser de apoyo aquí siempre que no esté trabajando en
 * ningún turno; si ya está en uno (a cargo o de apoyo), sigue sin poder sumarse.
 */
describe('TurnosService · apoyo y porterías', () => {
  const guardias: Record<number, any> = {
    1: { id: 1, nombre: 'Ana', condominio_id: 1, id_porteria: 10 },
    2: { id: 2, nombre: 'Beto', condominio_id: 1, id_porteria: 10 },
    3: { id: 3, nombre: 'Carla', condominio_id: 1, id_porteria: 20 },
    4: { id: 4, nombre: 'Dani', condominio_id: 1, id_porteria: null },
  };

  const armar = () => {
    const repo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      query: jest.fn(async (sql: string) =>
        sql.includes('FROM porterias') ? [{ id: 10 }, { id: 20 }] : [],
      ),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ ...x, id: 99 })),
    };
    const guardiasRepo: any = {
      findOne: jest.fn(async ({ where }) => guardias[where.id] ?? null),
      find: jest.fn(async ({ where }) =>
        (where.id._value as number[]).map((i) => guardias[i]).filter(Boolean),
      ),
    };
    const asistencia: any = {
      registrarInicio: jest.fn(),
      registrarSalidaPorTurnoPropio: jest.fn(),
    };
    const service = new TurnosService(
      repo,
      guardiasRepo,
      {} as any,
      asistencia,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 99 } as any);
    return Object.assign(service, { _asistencia: asistencia });
  };

  /** Simula que el guardia ya figura en un turno en curso (guardiasOcupados). */
  const ocupadoEn = (s: any, fila: object) =>
    s.repo.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM porterias') ? [{ id: 10 }, { id: 20 }] : [fila],
    );

  const dto = (extra: object) =>
    ({ observacion_inicio: 'ok', ...extra }) as any;

  it('acepta como apoyo a un guardia de otra portería que no está en ningún turno', async () => {
    const s = armar();
    await expect(
      s.create(dto({ id_porteria: 10, ids_guardias_apoyo: [3] }), 1, 1),
    ).resolves.toBeDefined();
  });

  it('también sin portería elegida (usa la del guardia a cargo)', async () => {
    const s = armar();
    await expect(
      s.create(dto({ ids_guardias_apoyo: [3] }), 1, 1),
    ).resolves.toBeDefined();
  });

  it('rechaza a un guardia de otra portería si ya está a cargo de un turno en curso', async () => {
    const s = armar();
    (s as any).repo.find.mockResolvedValue([{ id_guardia: 3 }]);
    await expect(
      s.create(dto({ id_porteria: 10, ids_guardias_apoyo: [3] }), 1, 1),
    ).rejects.toThrow(ConflictException);
  });

  it('acepta apoyo de la misma portería o sin portería asignada', async () => {
    const s = armar();
    await expect(
      s.create(dto({ id_porteria: 10, ids_guardias_apoyo: [2, 4] }), 1, 1),
    ).resolves.toBeDefined();
  });

  it('un guardia que solo figura de apoyo en el turno de otro puede iniciar el suyo y sale del ajeno', async () => {
    const s: any = armar();
    ocupadoEn(s, {
      id_guardia: 3,
      nombre: 'Carla',
      id_turno: 7,
      id_responsable: 1,
      responsable: 'Ana',
    });
    await expect(
      s.create(dto({ id_porteria: 20, confirmar_salida_apoyo: true }), 1, 3),
    ).resolves.toBeDefined();
    expect(s._asistencia.registrarSalidaPorTurnoPropio).toHaveBeenCalledWith(
      3,
      [7],
      1,
      expect.anything(),
    );
  });

  it('un guardia que está a cargo de otro turno no puede iniciar uno nuevo', async () => {
    const s: any = armar();
    ocupadoEn(s, {
      id_guardia: 3,
      nombre: 'Carla',
      id_turno: 7,
      id_responsable: 3,
      responsable: 'Carla',
    });
    await expect(s.create(dto({ id_porteria: 20 }), 1, 3)).rejects.toThrow(
      ConflictException,
    );
    expect(s._asistencia.registrarSalidaPorTurnoPropio).not.toHaveBeenCalled();
  });

  it('si no está en ningún turno no se registra ninguna salida', async () => {
    const s: any = armar();
    await s.create(dto({ id_porteria: 20 }), 1, 3);
    expect(s._asistencia.registrarSalidaPorTurnoPropio).not.toHaveBeenCalled();
  });

  it('avisa antes de sacarlo del turno ajeno: sin confirmación no crea el turno ni registra la salida', async () => {
    const s: any = armar();
    ocupadoEn(s, {
      id_guardia: 3,
      nombre: 'Carla',
      id_turno: 7,
      id_responsable: 1,
      responsable: 'Ana',
    });
    const err = await s.create(dto({ id_porteria: 20 }), 1, 3).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({
      error: 'APOYO_EN_OTRO_TURNO',
      message: expect.stringContaining('Ana'),
    });
    expect(s.repo.save).not.toHaveBeenCalled();
    expect(s._asistencia.registrarSalidaPorTurnoPropio).not.toHaveBeenCalled();
  });
});
