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
    const asistencia: any = { registrarInicio: jest.fn() };
    const service = new TurnosService(
      repo,
      guardiasRepo,
      {} as any,
      asistencia,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 99 } as any);
    return service;
  };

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
});
