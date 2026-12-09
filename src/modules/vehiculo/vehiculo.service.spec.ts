import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { VehiculosService } from './vehiculo.service';

function crear(
  existe: { casa?: boolean; residente?: boolean; familiar?: boolean } = {},
) {
  const { casa = true, residente = true, familiar = true } = existe;
  const vehiculosRepo: any = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    remove: jest.fn(),
  };
  const casasRepo: any = {
    findOne: jest.fn().mockResolvedValue(casa ? { id: 1 } : null),
  };
  const residentesRepo: any = {
    findOne: jest.fn().mockResolvedValue(residente ? { id: 1 } : null),
  };
  const familiaresRepo: any = {
    findOne: jest.fn().mockResolvedValue(familiar ? { id: 1 } : null),
  };
  const service = new VehiculosService(
    vehiculosRepo,
    casasRepo,
    residentesRepo,
    familiaresRepo,
  );
  return { service, vehiculosRepo, casasRepo, residentesRepo, familiaresRepo };
}

const base = { patente: 'ABCD12', tipo_vehiculo: 'auto', id_casa: 3 };

describe('VehiculosService (multi-condominio)', () => {
  it('findAll solo devuelve vehículos del condominio', async () => {
    const { service, vehiculosRepo } = crear();
    await service.findAll(5);
    expect(vehiculosRepo.find.mock.calls[0][0].where).toEqual({
      condominio_id: 5,
    });
  });

  it('findOne de un vehículo ajeno responde 404', async () => {
    const { service, vehiculosRepo } = crear();
    await expect(service.findOne(2, 5)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(vehiculosRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 2,
      condominio_id: 5,
    });
  });

  it('create exige UN solo dueño', async () => {
    const { service } = crear();
    await expect(service.create(base, 5)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      service.create({ ...base, id_residente: 1, id_familiar: 1 }, 5),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('create valida que casa y residente sean del condominio y guarda condominio_id', async () => {
    const { service, vehiculosRepo, casasRepo, residentesRepo } = crear();
    await service.create({ ...base, id_residente: 6 }, 5);
    expect(casasRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 3,
      condominio_id: 5,
    });
    expect(residentesRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 6,
      condominio_id: 5,
    });
    expect(vehiculosRepo.create.mock.calls[0][0].condominio_id).toBe(5);
  });

  it('create valida el familiar contra el condominio', async () => {
    const { service, familiaresRepo } = crear();
    await service.create({ ...base, id_familiar: 8 }, 5);
    expect(familiaresRepo.findOne.mock.calls[0][0].where).toEqual({
      id: 8,
      condominio_id: 5,
    });
  });

  it('create rechaza una casa de otro condominio', async () => {
    const { service, vehiculosRepo } = crear({ casa: false });
    await expect(
      service.create({ ...base, id_residente: 6 }, 5),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(vehiculosRepo.save).not.toHaveBeenCalled();
  });

  it('create rechaza un residente o un familiar de otro condominio', async () => {
    await expect(
      crear({ residente: false }).service.create(
        { ...base, id_residente: 6 },
        5,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      crear({ familiar: false }).service.create({ ...base, id_familiar: 6 }, 5),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('create responde 409 con patente duplicada en el condominio', async () => {
    const { service, vehiculosRepo } = crear();
    vehiculosRepo.save.mockRejectedValueOnce({ code: '23505' });
    await expect(
      service.create({ ...base, id_residente: 6 }, 5),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('update no permite reasignar a una casa de otro condominio', async () => {
    const { service, vehiculosRepo } = crear({ casa: false });
    vehiculosRepo.findOne.mockResolvedValue({ id: 2 });
    await expect(service.update(2, { id_casa: 99 }, 5)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(vehiculosRepo.save).not.toHaveBeenCalled();
  });

  it('update cambia de dueño residente a familiar limpiando el anterior', async () => {
    const { service, vehiculosRepo } = crear();
    vehiculosRepo.findOne.mockResolvedValue({
      id: 2,
      residente: { id: 1 },
      familiar: null,
    });
    const res: any = await service.update(2, { id_familiar: 4 }, 5);
    expect(res.familiar).toEqual({ id: 4 });
    expect(res.residente).toBeNull();
  });

  it('update no copia id_casa/id_residente sueltos a la entidad', async () => {
    const { service, vehiculosRepo } = crear();
    vehiculosRepo.findOne.mockResolvedValue({ id: 2 });
    const res: any = await service.update(2, { color: 'azul', id_casa: 3 }, 5);
    expect(res.color).toBe('azul');
    expect(res.id_casa).toBeUndefined();
  });

  it('remove de un vehículo ajeno responde 404 y no borra', async () => {
    const { service, vehiculosRepo } = crear();
    await expect(service.remove(2, 5)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(vehiculosRepo.remove).not.toHaveBeenCalled();
  });

  it('mis-vehiculos no entrega datos personales de los dueños', async () => {
    const { service, vehiculosRepo, residentesRepo } = crear();
    residentesRepo.findOne.mockResolvedValue({
      id: 1,
      es_dueno: true,
      casa: { id: 3 },
    });
    const persona = { id: 2, nombre: 'Ana', rut: '1-9', email: 'a@x.cl' };
    vehiculosRepo.find.mockResolvedValue([
      { id: 1, patente: 'ABCD12', residente: persona, familiar: null },
      { id: 2, patente: 'EFGH34', residente: null, familiar: persona },
    ]);
    const r = await service.misVehiculos(9, 5);
    expect(r[0].residente).toEqual({ id: 2, nombre: 'Ana' });
    expect(r[1].familiar).toEqual({ id: 2, nombre: 'Ana' });
  });

  it('mis-vehiculos y mis-familiares solo funcionan para el dueño de la casa', async () => {
    const { service, residentesRepo } = crear();
    residentesRepo.findOne.mockResolvedValue({
      id: 1,
      es_dueno: false,
      casa: { id: 3 },
    });
    await expect(service.misVehiculos(9, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.misFamiliares(9, 5)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
