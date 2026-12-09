import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResidentesService } from './residentes.service';

describe('ResidentesService - aislamiento por condominio', () => {
  const repo: any = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn((x) => x),
    remove: jest.fn(),
  };
  const casasRepo: any = { findOne: jest.fn() };
  const service = new ResidentesService(repo, casasRepo, {} as any);

  beforeEach(() => jest.clearAllMocks());

  it('findAll filtra por el condominio del usuario', async () => {
    repo.find.mockResolvedValue([]);
    await service.findAll(7);
    expect(repo.find.mock.calls[0][0].where).toEqual({ condominio_id: 7 });
  });

  it('findOne de un residente de otro condominio responde 404', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.findOne(5, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.findOne.mock.calls[0][0].where).toEqual({
      id: 5,
      condominio_id: 7,
    });
  });

  it('create asigna el condominio del usuario, no uno por defecto', async () => {
    const r: any = await service.create(
      { nombre: 'A', rut: '1-9', email: 'a@a.cl' } as any,
      7,
    );
    expect(r.condominio_id).toBe(7);
  });

  it('create rechaza una casa de otro condominio', async () => {
    casasRepo.findOne.mockResolvedValue(null);
    await expect(
      service.create(
        { nombre: 'A', rut: '1-9', email: 'a@a.cl', id_casa: 99 } as any,
        7,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(casasRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 99,
      condominio_id: 7,
    });
  });

  it('remove no borra si el residente no es del condominio', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.remove(5, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.remove).not.toHaveBeenCalled();
  });
});
