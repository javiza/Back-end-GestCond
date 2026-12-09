import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MiCasaService } from './mi-casa.service';

const casa = { id: 3, direccion: 'Los Lirios 123' };
const ana = {
  id: 1,
  nombre: 'Ana',
  rut: '11111111-1',
  email: 'ana@x.cl',
  es_dueno: true,
  casa,
};
const beto = { id: 2, nombre: 'Beto', rut: '22222222-2', email: 'b@x.cl' };

function crear(
  datos: {
    yo?: any;
    residentes?: any[];
    familiares?: any[];
    vehiculos?: any[];
  } = {},
) {
  const residentesRepo: any = {
    findOne: jest.fn().mockResolvedValue('yo' in datos ? datos.yo : ana),
    find: jest.fn().mockResolvedValue(datos.residentes ?? [ana]),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 77, ...x })),
    remove: jest.fn(),
  };
  const familiaresRepo: any = {
    find: jest.fn().mockResolvedValue(datos.familiares ?? []),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 88, ...x })),
    remove: jest.fn(),
  };
  const vehiculosRepo: any = {
    find: jest.fn().mockResolvedValue(datos.vehiculos ?? []),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 99, ...x })),
    remove: jest.fn(),
  };
  const service = new MiCasaService(
    residentesRepo,
    familiaresRepo,
    vehiculosRepo,
  );
  return { service, residentesRepo, familiaresRepo, vehiculosRepo };
}

describe('MiCasaService', () => {
  it('solo consulta la casa de la sesión, dentro del condominio y con personas activas', async () => {
    const t = crear();
    await t.service.obtener(9, 5);
    expect(t.residentesRepo.findOne.mock.calls[0][0].where).toEqual({
      usuario: { id: 9 },
      condominio_id: 5,
      activo: true,
    });
    expect(t.residentesRepo.find.mock.calls[0][0].where).toEqual({
      condominio_id: 5,
      casa: { id: 3 },
      activo: true,
    });
    expect(t.familiaresRepo.find.mock.calls[0][0].where).toMatchObject({
      condominio_id: 5,
      activo: true,
    });
    expect(t.vehiculosRepo.find.mock.calls[0][0].where).toEqual({
      condominio_id: 5,
      casa: { id: 3 },
    });
  });

  it('rechaza a quien no es residente activo o no tiene casa', async () => {
    await expect(crear({ yo: null }).service.obtener(9, 5)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      crear({ yo: { ...ana, casa: null } }).service.obtener(9, 5),
    ).rejects.toThrow(BadRequestException);
  });

  it('solo el dueño puede ver la información de los integrantes', async () => {
    const t = crear({ yo: { ...ana, es_dueno: false } });
    await expect(t.service.obtener(9, 5)).rejects.toThrow(ForbiddenException);
    expect(t.residentesRepo.find).not.toHaveBeenCalled();
    expect(t.familiaresRepo.find).not.toHaveBeenCalled();
    expect(t.vehiculosRepo.find).not.toHaveBeenCalled();
    await expect(t.service.permiso(9, 5)).resolves.toEqual({
      puede_ver_integrantes: false,
    });
    await expect(crear().service.permiso(9, 5)).resolves.toEqual({
      puede_ver_integrantes: true,
    });
  });

  it('reparte cada vehículo a su dueño y pone primero a quien consulta', async () => {
    const { service } = crear({
      yo: { ...beto, es_dueno: true, casa },
      residentes: [ana, beto],
      familiares: [{ id: 7, nombre: 'Cata', residente: ana }],
      vehiculos: [
        { id: 1, patente: 'AAAA11', residente: ana },
        { id: 2, patente: 'BBBB22', familiar: { id: 7 } },
        { id: 3, patente: 'CCCC33', residente: { id: 99 } },
        { id: 4, patente: 'DDDD44' },
      ],
    });
    const r = await service.obtener(9, 5);
    expect(
      r.integrantes.map((i) => [i.nombre, i.vehiculos.map((v) => v.patente)]),
    ).toEqual([
      ['Beto', []],
      ['Ana', ['AAAA11']],
      ['Cata', ['BBBB22']],
    ]);
    expect(r.integrantes[2].familiar_de).toBe('Ana');
    expect(r.otros_vehiculos.map((v) => v.patente)).toEqual([
      'CCCC33',
      'DDDD44',
    ]);
  });

  it('no repite a quien está como residente y como familiar', async () => {
    const { service } = crear({
      residentes: [ana, beto],
      familiares: [
        {
          id: 7,
          nombre: 'Beto',
          rut: '22.222.222-2',
          parentesco: 'Hermano',
          telefono: '+56911111111',
          residente: ana,
        },
      ],
      vehiculos: [{ id: 1, patente: 'AAAA11', familiar: { id: 7 } }],
    });
    const r = await service.obtener(9, 5);
    expect(r.integrantes).toHaveLength(2);
    expect(r.integrantes[1]).toMatchObject({
      tipo: 'residente',
      parentesco: 'Hermano',
      telefono: '+56911111111',
      vehiculos: [{ patente: 'AAAA11' }],
    });
  });

  it('no expone la cuenta de usuario de los integrantes', async () => {
    const { service } = crear({
      residentes: [{ ...ana, usuario: { id: 9, password: 'hash' } }],
    });
    const r = await service.obtener(9, 5);
    expect(JSON.stringify(r)).not.toContain('hash');
  });

  describe('administrar residentes (solo el dueño)', () => {
    const dto = { nombre: 'Carla Soto', rut: '33333333-3', email: 'c@x.cl' };

    it('crear: la casa sale de la sesión y nunca será dueño ni tendrá acceso', async () => {
      const t = crear();
      await t.service.crearResidente(dto, 9, 5);
      expect(t.residentesRepo.create.mock.calls[0][0]).toMatchObject({
        casa: { id: 3 },
        condominio_id: 5,
        es_dueno: false,
        activo: true,
      });
      expect(t.residentesRepo.create.mock.calls[0][0].usuario).toBeUndefined();
    });

    it('crear: quien no es dueño recibe 403', async () => {
      const t = crear({ yo: { ...ana, es_dueno: false } });
      await expect(t.service.crearResidente(dto, 9, 5)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(t.residentesRepo.save).not.toHaveBeenCalled();
    });

    it('crear: RUT o correo repetido responde 409', async () => {
      const t = crear();
      t.residentesRepo.save.mockRejectedValueOnce({ code: '23505' });
      await expect(t.service.crearResidente(dto, 9, 5)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('editar/eliminar: busca solo dentro de la casa y condominio de la sesión', async () => {
      const t = crear();
      t.residentesRepo.findOne
        .mockResolvedValueOnce(ana)
        .mockResolvedValueOnce(null);
      await expect(t.service.eliminarResidente(2, 9, 5)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(t.residentesRepo.findOne.mock.calls[1][0].where).toEqual({
        id: 2,
        condominio_id: 5,
        casa: { id: 3 },
      });
    });

    it('no se puede editar ni eliminar a un residente con acceso propio, a otro dueño ni a sí mismo', async () => {
      for (const objetivo of [
        { ...beto, usuario: 41 },
        { ...beto, es_dueno: true },
        { ...ana },
      ]) {
        const t = crear();
        t.residentesRepo.findOne
          .mockResolvedValueOnce(ana)
          .mockResolvedValueOnce(objetivo);
        await expect(
          t.service.actualizarResidente(
            objetivo.id,
            { nombre: 'Otro Nombre' },
            9,
            5,
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(t.residentesRepo.save).not.toHaveBeenCalled();
      }
    });

    it('editar y eliminar un residente simple funciona', async () => {
      const t = crear();
      t.residentesRepo.findOne.mockResolvedValue(ana);
      t.residentesRepo.findOne
        .mockResolvedValueOnce(ana)
        .mockResolvedValueOnce({ ...beto });
      await t.service.actualizarResidente(
        2,
        { nombre: ' Beto Nuevo ', telefono: '' },
        9,
        5,
      );
      expect(t.residentesRepo.save.mock.calls[0][0]).toMatchObject({
        id: 2,
        nombre: 'Beto Nuevo',
        telefono: null,
      });
      t.residentesRepo.findOne
        .mockResolvedValueOnce(ana)
        .mockResolvedValueOnce({ ...beto });
      await t.service.eliminarResidente(2, 9, 5);
      expect(t.residentesRepo.remove).toHaveBeenCalled();
    });

    it('obtener marca como editables solo a los residentes simples', async () => {
      const t = crear({
        residentes: [
          ana,
          { ...beto, usuario: 41 },
          { id: 4, nombre: 'Dani', rut: '1-9', email: 'd@x.cl' },
        ],
      });
      const r = await t.service.obtener(9, 5);
      expect(r.integrantes.map((i) => [i.nombre, i.editable])).toEqual([
        ['Ana', false],
        ['Beto', false],
        ['Dani', true],
      ]);
    });
  });

  describe('familiares y vehículos del dueño', () => {
    it('un residente que no es dueño no puede crear familiares ni vehículos', async () => {
      const t = crear({ yo: { ...ana, es_dueno: false } });
      await expect(
        t.service.crearFamiliar({ nombre: 'Carla' } as any, 9, 5),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        t.service.crearVehiculo(
          {
            patente: 'ABCD12',
            tipo_vehiculo: 'auto',
            dueno_tipo: 'residente',
            dueno_id: 1,
          },
          9,
          5,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(t.service.eliminarVehiculo(1, 9, 5)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('crea un familiar asociado al dueño dentro de su condominio', async () => {
      const t = crear();
      const r = await t.service.crearFamiliar(
        { nombre: ' Carla ', rut: '12345678-k', parentesco: 'Hija' },
        9,
        5,
      );
      expect(r).toEqual({ id: 88 });
      expect(t.familiaresRepo.save.mock.calls[0][0]).toMatchObject({
        nombre: 'Carla',
        rut: '12345678-K',
        condominio_id: 5,
        residente: { id: ana.id },
      });
    });

    it('no deja asociar un familiar a un residente de otra casa', async () => {
      const t = crear();
      t.residentesRepo.findOne
        .mockResolvedValueOnce(ana) // sesión
        .mockResolvedValueOnce(null); // residente pedido, no es de la casa
      await expect(
        t.service.crearFamiliar({ nombre: 'Carla', id_residente: 50 }, 9, 5),
      ).rejects.toThrow(BadRequestException);
      expect(t.familiaresRepo.save).not.toHaveBeenCalled();
    });

    it('edita y elimina solo familiares de su casa', async () => {
      const t = crear();
      await expect(
        t.service.actualizarFamiliar(7, { nombre: 'X Y Z' }, 9, 5),
      ).rejects.toThrow(NotFoundException);
      await expect(t.service.eliminarFamiliar(7, 9, 5)).rejects.toThrow(
        NotFoundException,
      );
      expect(t.familiaresRepo.findOne.mock.calls[0][0].where).toEqual({
        id: 7,
        condominio_id: 5,
        residente: { casa: { id: 3 } },
      });

      const fam = {
        id: 7,
        nombre: 'Carla',
        telefono: '123456',
        residente: ana,
      };
      t.familiaresRepo.findOne.mockResolvedValue(fam);
      await t.service.actualizarFamiliar(7, { telefono: '' }, 9, 5);
      expect(fam.telefono).toBeNull();
      await t.service.eliminarFamiliar(7, 9, 5);
      expect(t.familiaresRepo.remove).toHaveBeenCalledWith(fam);
    });

    it('registra un vehículo en la casa del dueño, a nombre de un integrante de la casa', async () => {
      const t = crear();
      const r = await t.service.crearVehiculo(
        {
          patente: 'ab cd.12',
          tipo_vehiculo: 'auto',
          dueno_tipo: 'residente',
          dueno_id: 1,
        },
        9,
        5,
      );
      expect(r).toEqual({ id: 99 });
      expect(t.vehiculosRepo.save.mock.calls[0][0]).toMatchObject({
        patente: 'ABCD12',
        condominio_id: 5,
        casa: { id: 3 },
        residente: { id: 1 },
        familiar: null,
      });
    });

    it('patente repetida responde 409', async () => {
      const t = crear();
      t.vehiculosRepo.save.mockRejectedValue({ code: '23505' });
      await expect(
        t.service.crearVehiculo(
          {
            patente: 'ABCD12',
            tipo_vehiculo: 'auto',
            dueno_tipo: 'residente',
            dueno_id: 1,
          },
          9,
          5,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('edita, reasigna y elimina vehículos de su casa; no los de otra', async () => {
      const t = crear();
      await expect(t.service.eliminarVehiculo(4, 9, 5)).rejects.toThrow(
        NotFoundException,
      );
      expect(t.vehiculosRepo.findOne.mock.calls[0][0].where).toEqual({
        id: 4,
        condominio_id: 5,
        casa: { id: 3 },
      });

      const veh: any = {
        id: 4,
        patente: 'ABCD12',
        color: 'rojo',
        residente: ana,
        familiar: null,
      };
      t.vehiculosRepo.findOne.mockResolvedValue(veh);
      t.familiaresRepo.findOne.mockResolvedValue({ id: 7 });
      await t.service.actualizarVehiculo(
        4,
        { color: '', dueno_tipo: 'familiar', dueno_id: 7 },
        9,
        5,
      );
      expect(veh.color).toBeNull();
      expect(veh.familiar).toEqual({ id: 7 });
      expect(veh.residente).toBeNull();

      await t.service.eliminarVehiculo(4, 9, 5);
      expect(t.vehiculosRepo.remove).toHaveBeenCalledWith(veh);
    });
  });
});
