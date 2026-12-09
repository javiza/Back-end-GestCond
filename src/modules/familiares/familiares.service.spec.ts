import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FamiliaresService } from './familiares.service';

function crear(residenteExiste = true) {
  const repo: any = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    remove: jest.fn(),
  };
  const residentesRepo: any = {
    findOne: jest.fn().mockResolvedValue(residenteExiste ? { id: 1 } : null),
  };
  return {
    service: new FamiliaresService(repo, residentesRepo),
    repo,
    residentesRepo,
  };
}

describe('FamiliaresService (multi-condominio)', () => {
  it('findAll filtra por condominio', async () => {
    const { service, repo } = crear();
    await service.findAll(3);
    expect(repo.find.mock.calls[0][0].where).toEqual({ condominio_id: 3 });
  });

  it('findOne de un familiar ajeno responde 404', async () => {
    const { service, repo } = crear();
    await expect(service.findOne(1, 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.findOne.mock.calls[0][0].where).toEqual({
      id: 1,
      condominio_id: 3,
    });
  });

  it('create valida el residente contra el condominio y guarda condominio_id', async () => {
    const { service, repo, residentesRepo } = crear();
    await service.create({ nombre: 'Ana', id_residente: 2 }, 3);
    expect(residentesRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 2,
      condominio_id: 3,
    });
    expect(repo.create.mock.calls[0][0].condominio_id).toBe(3);
  });

  it('create rechaza un residente de otro condominio', async () => {
    const { service, repo } = crear(false);
    await expect(
      service.create({ nombre: 'Ana', id_residente: 2 } as any, 3),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('update rechaza mover el familiar a un residente de otro condominio', async () => {
    const { service, repo } = crear(false);
    repo.findOne.mockResolvedValue({ id: 1 });
    await expect(
      service.update(1, { id_residente: 9 } as any, 3),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('remove de un familiar ajeno responde 404 y no borra', async () => {
    const { service, repo } = crear();
    await expect(service.remove(1, 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.remove).not.toHaveBeenCalled();
  });
});
