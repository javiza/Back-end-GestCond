import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { GuardiasService } from './guardias.service';

function crear() {
  const guardiasRepo: any = {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 10, ...x })),
    query: jest.fn().mockResolvedValue([]),
  };
  guardiasRepo.manager = {
    transaction: jest.fn(async (cb) =>
      cb({ save: guardiasRepo.save, query: guardiasRepo.query }),
    ),
  };
  const usuariosRepo: any = { findOne: jest.fn().mockResolvedValue(null) };
  const empresasRepo: any = { findOne: jest.fn().mockResolvedValue(null) };
  const service = new GuardiasService(guardiasRepo, usuariosRepo, empresasRepo);
  return { service, guardiasRepo, usuariosRepo, empresasRepo };
}

const dto = { nombre: 'Carlos', rut: '12345678-9' };

describe('GuardiasService (multi-condominio)', () => {
  it('findAll solo lista guardias activos del condominio', async () => {
    const { service, guardiasRepo } = crear();
    await service.findAll(4);
    expect(guardiasRepo.find.mock.calls[0][0].where).toEqual({
      activo: true,
      condominio_id: 4,
    });
  });

  it('findOne responde 404 si el guardia es de otro condominio', async () => {
    const { service, guardiasRepo } = crear();
    await expect(service.findOne(1, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(guardiasRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 1,
      condominio_id: 4,
    });
  });

  it('create busca duplicados solo dentro del condominio y guarda con su condominio_id', async () => {
    const { service, guardiasRepo } = crear();
    guardiasRepo.findOne
      .mockResolvedValueOnce(null) // duplicados
      .mockResolvedValueOnce({ id: 10 }); // recarga final
    await service.create({ ...dto, email: 'c@c.cl' }, 4);
    expect(guardiasRepo.findOne.mock.calls[0][0].where).toEqual([
      { rut: '12345678-9', condominio_id: 4 },
      { email: 'c@c.cl', condominio_id: 4 },
    ]);
    expect(guardiasRepo.create.mock.calls[0][0].condominio_id).toBe(4);
  });

  it('create responde 409 (y no 500) cuando el RUT ya existe en el condominio', async () => {
    const { service, guardiasRepo } = crear();
    guardiasRepo.findOne.mockResolvedValueOnce({ id: 1 });
    await expect(service.create(dto, 4)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('create rechaza una empresa de otro condominio', async () => {
    const { service, empresasRepo } = crear();
    await expect(
      service.create({ ...dto, id_empresa_contratista: 8 }, 4),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(empresasRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 8,
      condominio_id: 4,
    });
  });

  it('create rechaza un usuario sin membresía en el condominio', async () => {
    const { service, usuariosRepo, guardiasRepo } = crear();
    usuariosRepo.findOne.mockResolvedValue({ id: 9 });
    guardiasRepo.query.mockResolvedValue([]); // sin membresía
    await expect(
      service.create({ ...dto, id_usuario: 9 }, 4),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(guardiasRepo.query.mock.calls[0][1]).toEqual([9, 4]);
  });

  it('create acepta un usuario con membresía activa', async () => {
    const { service, usuariosRepo, guardiasRepo } = crear();
    usuariosRepo.findOne.mockResolvedValue({ id: 9 });
    guardiasRepo.query.mockResolvedValue([{}]);
    guardiasRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 10 });
    await expect(
      service.create({ ...dto, id_usuario: 9 }, 4),
    ).resolves.toBeDefined();
  });

  it('create traduce un RUT duplicado de la BD a 409 y un CHECK a 400', async () => {
    const { service, guardiasRepo } = crear();
    guardiasRepo.save.mockRejectedValueOnce({ code: '23505' });
    await expect(service.create(dto, 4)).rejects.toBeInstanceOf(
      ConflictException,
    );
    guardiasRepo.save.mockRejectedValueOnce({ code: '23514' });
    await expect(service.create(dto, 4)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('update y remove de un guardia ajeno responden 404 sin modificar nada', async () => {
    const { service, guardiasRepo } = crear();
    await expect(service.update(1, { nombre: 'X' }, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.remove(1, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(guardiasRepo.save).not.toHaveBeenCalled();
  });

  it('remove es baja lógica', async () => {
    const { service, guardiasRepo } = crear();
    const g = { id: 1, activo: true };
    guardiasRepo.findOne.mockResolvedValue(g);
    await service.remove(1, 4);
    expect(guardiasRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ activo: false }),
    );
  });
});
