import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Residente } from './entities/residente.entity';
import { Familiar } from '../familiares/entities/familiare.entity';
import { Vehiculo } from '../vehiculo/entities/vehiculo.entity';
import {
  ActualizarFamiliarMiCasaDto,
  ActualizarResidenteMiCasaDto,
  ActualizarVehiculoMiCasaDto,
  CrearFamiliarMiCasaDto,
  CrearResidenteMiCasaDto,
  CrearVehiculoMiCasaDto,
} from './dto/residente-mi-casa.dto';

export interface VehiculoIntegrante {
  id: number;
  patente: string;
  tipo_vehiculo: string | null;
  marca: string | null;
  modelo: string | null;
  color: string | null;
  /** A nombre de quién está; null si su dueño ya no figura en la casa. */
  dueno_tipo: 'residente' | 'familiar' | null;
  dueno_id: number | null;
}

export interface Integrante {
  tipo: 'residente' | 'familiar';
  id: number;
  nombre: string;
  rut: string | null;
  email: string | null;
  telefono: string | null;
  es_dueno: boolean;
  es_yo: boolean;
  /** El dueño puede editarlo y eliminarlo (familiares y residentes sin acceso propio a la app). */
  editable: boolean;
  parentesco: string | null;
  /** Solo familiares: nombre del residente al que están asociados. */
  familiar_de: string | null;
  vehiculos: VehiculoIntegrante[];
}

export interface MiCasa {
  casa: { id: number; direccion: string };
  integrantes: Integrante[];
  /** Vehículos de la casa cuyo dueño no figura entre los integrantes activos. */
  otros_vehiculos: VehiculoIntegrante[];
}

const normalizarRut = (rut?: string | null) =>
  (rut ?? '').replace(/[^0-9kK]/g, '').toUpperCase();

const datosVehiculo = (v: Vehiculo): VehiculoIntegrante => ({
  id: v.id,
  patente: v.patente,
  tipo_vehiculo: v.tipo_vehiculo ?? null,
  marca: v.marca ?? null,
  modelo: v.modelo ?? null,
  color: v.color ?? null,
  dueno_tipo: v.familiar ? 'familiar' : v.residente ? 'residente' : null,
  dueno_id: v.familiar?.id ?? v.residente?.id ?? null,
});

const limpio = (v?: string | null) => v?.trim() || null;

/** La casa del locatario autenticado (dueño): la ve y administra a sus integrantes y vehículos. */
@Injectable()
export class MiCasaService {
  constructor(
    @InjectRepository(Residente)
    private readonly residentesRepo: Repository<Residente>,
    @InjectRepository(Familiar)
    private readonly familiaresRepo: Repository<Familiar>,
    @InjectRepository(Vehiculo)
    private readonly vehiculosRepo: Repository<Vehiculo>,
  ) {}

  private async residenteDeSesion(idUsuario: number, condominioId: number) {
    const yo = await this.residentesRepo.findOne({
      where: {
        usuario: { id: idUsuario },
        condominio_id: condominioId,
        activo: true,
      },
      relations: { casa: true },
    });
    if (!yo) {
      throw new ForbiddenException(
        'Tu sesión no está asociada a un residente activo.',
      );
    }
    return yo;
  }

  /**
   * El dueño solo gestiona residentes "simples": no él mismo, no otros dueños y no quienes ya
   * tienen su propio acceso a la app (cambiarles el correo o borrarlos tocaría su cuenta).
   */
  private esGestionable(r: Residente, yo: Residente): boolean {
    return r.id !== yo.id && !r.es_dueno && !r.usuario;
  }

  private async dueñoConCasa(idUsuario: number, condominioId: number) {
    const yo = await this.residenteDeSesion(idUsuario, condominioId);
    if (!yo.es_dueno) {
      throw new ForbiddenException(
        'Solo el dueño de la casa puede administrar a sus integrantes.',
      );
    }
    if (!yo.casa) {
      throw new BadRequestException('Tu residente no tiene una casa asignada.');
    }
    return yo;
  }

  private async residenteGestionable(
    id: number,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const residente = await this.residentesRepo.findOne({
      // la casa y el condominio salen de la sesión: no se puede tocar un residente de otra casa
      where: { id, condominio_id: condominioId, casa: { id: yo.casa!.id } },
      loadRelationIds: { relations: ['usuario'] },
    });
    if (!residente) throw new NotFoundException('Residente no encontrado.');
    if (!this.esGestionable(residente, yo)) {
      throw new ForbiddenException(
        'Este residente no se puede modificar desde tu sesión. Solicítalo a la administración.',
      );
    }
    return residente;
  }

  private errorBd(error: any): never {
    if (error?.code === '23505') {
      throw new ConflictException('El RUT o correo ya están registrados');
    }
    throw error;
  }

  async crearResidente(
    dto: CrearResidenteMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    try {
      const nuevo = await this.residentesRepo.save(
        this.residentesRepo.create({
          nombre: dto.nombre.trim(),
          rut: dto.rut.toUpperCase(),
          email: dto.email.trim(),
          telefono: dto.telefono?.trim() || undefined,
          activo: true,
          es_dueno: false,
          condominio_id: condominioId,
          casa: { id: yo.casa!.id } as any,
        }),
      );
      return { id: nuevo.id };
    } catch (error) {
      return this.errorBd(error);
    }
  }

  async actualizarResidente(
    id: number,
    dto: ActualizarResidenteMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const residente = await this.residenteGestionable(
      id,
      idUsuario,
      condominioId,
    );
    if (dto.nombre !== undefined) residente.nombre = dto.nombre.trim();
    if (dto.rut !== undefined) residente.rut = dto.rut.toUpperCase();
    if (dto.email !== undefined) residente.email = dto.email.trim();
    if (dto.telefono !== undefined) {
      residente.telefono = dto.telefono?.trim() || (null as any);
    }
    try {
      await this.residentesRepo.save(residente);
    } catch (error) {
      this.errorBd(error);
    }
    return { id };
  }

  async eliminarResidente(id: number, idUsuario: number, condominioId: number) {
    const residente = await this.residenteGestionable(
      id,
      idUsuario,
      condominioId,
    );
    // Sus familiares se eliminan con él; sus vehículos quedan en la casa sin dueño asignado.
    await this.residentesRepo.remove(residente);
    return { ok: true };
  }

  // ---------- Familiares ----------

  /** Residente activo de la casa del dueño (para colgarle familiares o vehículos). */
  private async residenteDeLaCasa(
    id: number,
    yo: Residente,
    condominioId: number,
  ) {
    const r = await this.residentesRepo.findOne({
      where: {
        id,
        condominio_id: condominioId,
        casa: { id: yo.casa!.id },
        activo: true,
      },
    });
    if (!r) {
      throw new BadRequestException('Ese residente no pertenece a tu casa.');
    }
    return r;
  }

  private async familiarDeLaCasa(
    id: number,
    yo: Residente,
    condominioId: number,
  ) {
    const f = await this.familiaresRepo.findOne({
      where: {
        id,
        condominio_id: condominioId,
        residente: { casa: { id: yo.casa!.id } },
      },
      relations: { residente: true },
    });
    if (!f) throw new NotFoundException('Familiar no encontrado.');
    return f;
  }

  async crearFamiliar(
    dto: CrearFamiliarMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const responsable = dto.id_residente
      ? await this.residenteDeLaCasa(dto.id_residente, yo, condominioId)
      : yo;
    try {
      const nuevo = await this.familiaresRepo.save(
        this.familiaresRepo.create({
          nombre: dto.nombre.trim(),
          rut: limpio(dto.rut)?.toUpperCase() ?? null,
          parentesco: limpio(dto.parentesco),
          telefono: limpio(dto.telefono),
          email: limpio(dto.email),
          activo: true,
          condominio_id: condominioId,
          residente: { id: responsable.id } as any,
        }),
      );
      return { id: nuevo.id };
    } catch (error) {
      return this.errorBd(error);
    }
  }

  async actualizarFamiliar(
    id: number,
    dto: ActualizarFamiliarMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const familiar = await this.familiarDeLaCasa(id, yo, condominioId);
    if (dto.nombre !== undefined) familiar.nombre = dto.nombre.trim();
    if (dto.rut !== undefined)
      familiar.rut = limpio(dto.rut)?.toUpperCase() ?? null;
    if (dto.parentesco !== undefined)
      familiar.parentesco = limpio(dto.parentesco);
    if (dto.telefono !== undefined) familiar.telefono = limpio(dto.telefono);
    if (dto.email !== undefined) familiar.email = limpio(dto.email);
    if (dto.id_residente) {
      const r = await this.residenteDeLaCasa(
        dto.id_residente,
        yo,
        condominioId,
      );
      familiar.residente = { id: r.id } as any;
    }
    try {
      await this.familiaresRepo.save(familiar);
    } catch (error) {
      this.errorBd(error);
    }
    return { id };
  }

  async eliminarFamiliar(id: number, idUsuario: number, condominioId: number) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const familiar = await this.familiarDeLaCasa(id, yo, condominioId);
    // Sus vehículos quedan en la casa sin dueño asignado (el dueño puede reasignarlos).
    await this.familiaresRepo.remove(familiar);
    return { ok: true };
  }

  // ---------- Vehículos ----------

  private async vehiculoDeLaCasa(
    id: number,
    yo: Residente,
    condominioId: number,
  ) {
    const v = await this.vehiculosRepo.findOne({
      where: { id, condominio_id: condominioId, casa: { id: yo.casa!.id } },
      relations: { residente: true, familiar: true },
    });
    if (!v) throw new NotFoundException('Vehículo no encontrado.');
    return v;
  }

  /** El dueño del vehículo debe ser un residente o familiar de la misma casa. */
  private async duenoDeVehiculo(
    tipo: 'residente' | 'familiar',
    id: number,
    yo: Residente,
    condominioId: number,
  ) {
    if (tipo === 'residente') {
      await this.residenteDeLaCasa(id, yo, condominioId);
      return { residente: { id } as any, familiar: null };
    }
    const f = await this.familiarDeLaCasa(id, yo, condominioId);
    return { residente: null, familiar: { id: f.id } as any };
  }

  private errorPatente(error: any): never {
    if (error?.code === '23505') {
      throw new ConflictException('Esa patente ya está registrada.');
    }
    throw error;
  }

  async crearVehiculo(
    dto: CrearVehiculoMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const dueno = await this.duenoDeVehiculo(
      dto.dueno_tipo,
      dto.dueno_id,
      yo,
      condominioId,
    );
    try {
      const nuevo = await this.vehiculosRepo.save(
        this.vehiculosRepo.create({
          patente: dto.patente.replace(/[\s.]/g, '').toUpperCase(),
          tipo_vehiculo: dto.tipo_vehiculo.trim(),
          marca: limpio(dto.marca) ?? undefined,
          modelo: limpio(dto.modelo) ?? undefined,
          color: limpio(dto.color) ?? undefined,
          condominio_id: condominioId,
          casa: { id: yo.casa!.id } as any,
          ...dueno,
        }),
      );
      return { id: nuevo.id };
    } catch (error) {
      return this.errorPatente(error);
    }
  }

  async actualizarVehiculo(
    id: number,
    dto: ActualizarVehiculoMiCasaDto,
    idUsuario: number,
    condominioId: number,
  ) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const vehiculo = await this.vehiculoDeLaCasa(id, yo, condominioId);
    if (dto.patente !== undefined) {
      vehiculo.patente = dto.patente.replace(/[\s.]/g, '').toUpperCase();
    }
    if (dto.tipo_vehiculo !== undefined) {
      vehiculo.tipo_vehiculo = dto.tipo_vehiculo.trim();
    }
    if (dto.marca !== undefined) vehiculo.marca = limpio(dto.marca) as any;
    if (dto.modelo !== undefined) vehiculo.modelo = limpio(dto.modelo) as any;
    if (dto.color !== undefined) vehiculo.color = limpio(dto.color) as any;
    if (dto.dueno_tipo || dto.dueno_id) {
      if (!dto.dueno_tipo || !dto.dueno_id) {
        throw new BadRequestException(
          'Para cambiar el dueño indica el tipo y la persona.',
        );
      }
      const dueno = await this.duenoDeVehiculo(
        dto.dueno_tipo,
        dto.dueno_id,
        yo,
        condominioId,
      );
      vehiculo.residente = dueno.residente;
      vehiculo.familiar = dueno.familiar;
    }
    try {
      await this.vehiculosRepo.save(vehiculo);
    } catch (error) {
      this.errorPatente(error);
    }
    return { id };
  }

  async eliminarVehiculo(id: number, idUsuario: number, condominioId: number) {
    const yo = await this.dueñoConCasa(idUsuario, condominioId);
    const vehiculo = await this.vehiculoDeLaCasa(id, yo, condominioId);
    await this.vehiculosRepo.remove(vehiculo);
    return { ok: true };
  }

  /** Le dice a la app si debe ofrecer la sección de integrantes. */
  async permiso(idUsuario: number, condominioId: number) {
    const yo = await this.residenteDeSesion(idUsuario, condominioId);
    return { puede_ver_integrantes: !!yo.es_dueno && !!yo.casa };
  }

  /**
   * Solo el dueño de la casa puede ver a sus integrantes. La casa sale siempre de la sesión:
   * no se puede pedir la de otra. Solo se entregan los campos listados (nunca datos de la
   * cuenta de usuario).
   */
  async obtener(idUsuario: number, condominioId: number): Promise<MiCasa> {
    const yo = await this.residenteDeSesion(idUsuario, condominioId);
    if (!yo.es_dueno) {
      throw new ForbiddenException(
        'Solo el dueño de la casa puede ver la información de sus integrantes.',
      );
    }
    if (!yo.casa) {
      throw new BadRequestException('Tu residente no tiene una casa asignada.');
    }
    const casa = yo.casa;

    const residentes = await this.residentesRepo.find({
      where: {
        condominio_id: condominioId,
        casa: { id: casa.id },
        activo: true,
      },
      // solo el id del usuario (no sus datos): sirve para saber si tiene acceso propio a la app
      loadRelationIds: { relations: ['usuario'] },
      order: { nombre: 'ASC' },
    });

    const familiares = await this.familiaresRepo.find({
      where: {
        condominio_id: condominioId,
        residente: { id: In(residentes.map((r) => r.id)) },
        activo: true,
      },
      relations: { residente: true },
      order: { nombre: 'ASC' },
    });

    const vehiculos = await this.vehiculosRepo.find({
      where: { condominio_id: condominioId, casa: { id: casa.id } },
      relations: { residente: true, familiar: true },
      order: { patente: 'ASC' },
    });

    const porResidente = new Map<number, Integrante>();
    const porFamiliar = new Map<number, Integrante>();
    const porRut = new Map<string, Integrante>();
    const integrantes: Integrante[] = [];

    for (const r of residentes) {
      const integrante: Integrante = {
        tipo: 'residente',
        id: r.id,
        nombre: r.nombre,
        rut: r.rut || null,
        email: r.email || null,
        telefono: r.telefono || null,
        es_dueno: !!r.es_dueno,
        es_yo: r.id === yo.id,
        editable: this.esGestionable(r, yo),
        parentesco: null,
        familiar_de: null,
        vehiculos: [],
      };
      integrantes.push(integrante);
      porResidente.set(r.id, integrante);
      const rut = normalizarRut(r.rut);
      if (rut) porRut.set(rut, integrante);
    }

    for (const f of familiares) {
      const rut = normalizarRut(f.rut);
      // La misma persona (mismo RUT) aparece una sola vez, con sus datos juntos
      const repetido = rut ? porRut.get(rut) : undefined;
      if (repetido) {
        repetido.telefono ??= f.telefono || null;
        repetido.email ??= f.email || null;
        repetido.parentesco ??= f.parentesco || null;
        porFamiliar.set(f.id, repetido);
        continue;
      }
      const integrante: Integrante = {
        tipo: 'familiar',
        id: f.id,
        nombre: f.nombre,
        rut: f.rut || null,
        email: f.email || null,
        telefono: f.telefono || null,
        es_dueno: false,
        es_yo: false,
        editable: true,
        parentesco: f.parentesco || null,
        familiar_de: f.residente?.nombre ?? null,
        vehiculos: [],
      };
      integrantes.push(integrante);
      porFamiliar.set(f.id, integrante);
      if (rut) porRut.set(rut, integrante);
    }

    const otros: VehiculoIntegrante[] = [];
    for (const v of vehiculos) {
      const dueno = v.familiar
        ? porFamiliar.get(v.familiar.id)
        : v.residente
          ? porResidente.get(v.residente.id)
          : undefined;
      (dueno ? dueno.vehiculos : otros).push(datosVehiculo(v));
    }

    // Primero quien consulta; luego residentes y familiares por nombre
    integrantes.sort((a, b) => Number(b.es_yo) - Number(a.es_yo));

    return {
      casa: { id: casa.id, direccion: casa.direccion },
      integrantes,
      otros_vehiculos: otros,
    };
  }
}
