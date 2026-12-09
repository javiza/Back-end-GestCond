import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Guardia } from './entities/guardia.entity';
import { CreateGuardiaDto } from './dto/create-guardia.dto';
import { UpdateGuardiaDto } from './dto/update-guardia.dto';
import { EmpresaContratista } from '../empresas-contratistas/entities/empresa-contratista.entity';
import { Usuario } from '../usuarios/entities/usuarios.entity';
import { esMiembroActivo } from '../../common/tenant/membresia';
import { sincronizarAcceso } from '../usuarios/ficha-sync';

@Injectable()
export class GuardiasService {
  private readonly logger = new Logger(GuardiasService.name);

  constructor(
    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,

    @InjectRepository(Usuario)
    private readonly usuariosRepo: Repository<Usuario>,

    @InjectRepository(EmpresaContratista)
    private readonly empresasRepo: Repository<EmpresaContratista>,
  ) {}

  /**
   * Normaliza el RUT para guardarlo en BD respetando el CHECK:
   * - Elimina puntos.
   * - Asegura el guion antes del DV (si viene sin guion).
   * - DV en mayúscula.
   * Ej: "15.700.052-7" -> "15700052-7", "157000527" -> "15700052-7"
   */
  private normalizeRutForDb(rut: string): string {
    if (!rut) throw new BadRequestException('RUT vacío.');
    const clean = rut.replace(/\./g, '').toUpperCase().trim();
    if (clean.includes('-')) return clean;
    if (clean.length < 2) {
      throw new BadRequestException('RUT demasiado corto.');
    }
    return `${clean.slice(0, -1)}-${clean.slice(-1)}`;
  }

  /** La empresa debe ser del mismo condominio. */
  private async empresaDelCondominio(
    id: number,
    condominioId: number,
  ): Promise<EmpresaContratista> {
    const empresa = await this.empresasRepo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!empresa) {
      throw new NotFoundException(
        `La empresa contratista con ID ${id} no existe.`,
      );
    }
    return empresa;
  }

  /** El usuario debe existir y tener membresía activa en el condominio (usuarios no lleva condominio_id). */
  private async usuarioDelCondominio(
    id: number,
    condominioId: number,
  ): Promise<Usuario> {
    const usuario = await this.usuariosRepo.findOne({ where: { id } });
    if (
      !usuario ||
      !(await esMiembroActivo(this.guardiasRepo, id, condominioId))
    ) {
      throw new NotFoundException(`El usuario con ID ${id} no existe.`);
    }
    return usuario;
  }

  private traducirErrorBd(error: any, accion: string): never {
    if (error instanceof HttpException) throw error;
    if (error?.code === '23505') {
      throw new ConflictException('RUT o correo ya existen.');
    }
    if (error?.code === '23514') {
      throw new BadRequestException(
        'El RUT no cumple el formato requerido (ej: 12345678-9).',
      );
    }
    // El trigger de integridad multi-tenant rechaza vínculos entre condominios distintos
    if (error?.code === 'P0001' || error?.code === '23503') {
      throw new BadRequestException(
        'Alguna de las relaciones indicadas no pertenece a tu condominio.',
      );
    }
    this.logger.error(
      `Error al ${accion} guardia: ${error?.message}`,
      error?.stack,
    );
    throw new InternalServerErrorException(`Error al ${accion} el guardia.`);
  }

  /** Guarda la ficha y su acceso en una sola transacción: o cambian los dos o ninguno. */
  private async guardarConAcceso(
    guardia: Guardia,
    condominioId: number,
    reactivar = false,
  ): Promise<void> {
    await this.guardiasRepo.manager.transaction(async (em) => {
      await em.save(guardia);
      await sincronizarAcceso(em, 'guardia', guardia, condominioId, reactivar);
    });
  }

  async create(dto: CreateGuardiaDto, condominioId: number): Promise<Guardia> {
    try {
      const rutNormalizado = this.normalizeRutForDb(dto.rut);

      // Duplicado por RUT o email, solo dentro del condominio (el mismo RUT puede existir en otro)
      const existente = await this.guardiasRepo.findOne({
        where: [
          { rut: rutNormalizado, condominio_id: condominioId },
          ...(dto.email
            ? [{ email: dto.email, condominio_id: condominioId }]
            : []),
        ],
      });
      if (existente) {
        throw new ConflictException(
          'Ya existe un guardia con este RUT o correo.',
        );
      }

      const empresa = dto.id_empresa_contratista
        ? await this.empresaDelCondominio(
            dto.id_empresa_contratista,
            condominioId,
          )
        : null;
      const usuario = dto.id_usuario
        ? await this.usuarioDelCondominio(dto.id_usuario, condominioId)
        : null;

      const nuevo = this.guardiasRepo.create({
        nombre: dto.nombre.trim(),
        rut: rutNormalizado,
        telefono: dto.telefono?.trim() ?? null,
        email: dto.email?.trim() ?? null,
        condominio_id: condominioId,
        usuario,
        empresaContratista: empresa,
      });

      const guardado = await this.guardiasRepo.save(nuevo);
      return await this.findOne(guardado.id, condominioId);
    } catch (error: any) {
      return this.traducirErrorBd(error, 'crear');
    }
  }

  async findAll(condominioId: number): Promise<Guardia[]> {
    return this.guardiasRepo.find({
      select: {
        id: true,
        nombre: true,
        rut: true,
        telefono: true,
        email: true,
        activo: true,
        id_porteria: true,
        fecha_creacion: true,
      },
      relations: ['usuario', 'empresaContratista'],
      where: { activo: true, condominio_id: condominioId },
      order: { nombre: 'ASC' },
    });
  }

  async findOne(id: number, condominioId: number): Promise<Guardia> {
    const guardia = await this.guardiasRepo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['usuario', 'empresaContratista'],
    });
    if (!guardia) {
      throw new NotFoundException(`Guardia con ID ${id} no encontrado.`);
    }
    return guardia;
  }

  async update(
    id: number,
    dto: UpdateGuardiaDto,
    condominioId: number,
  ): Promise<Guardia> {
    const guardia = await this.findOne(id, condominioId);
    const estabaInactivo = guardia.activo === false;

    if (dto.nombre !== undefined) guardia.nombre = dto.nombre.trim();
    if (dto.rut !== undefined) guardia.rut = this.normalizeRutForDb(dto.rut);
    if (dto.telefono !== undefined)
      guardia.telefono = dto.telefono?.trim() ?? null;
    if (dto.email !== undefined) guardia.email = dto.email?.trim() ?? null;
    if (dto.activo !== undefined) guardia.activo = dto.activo;
    if (dto.puede_autorizar_excepciones !== undefined)
      guardia.puede_autorizar_excepciones = dto.puede_autorizar_excepciones;

    // Empresa y usuario son nullable en BD: null limpia la relación
    if (dto.id_empresa_contratista !== undefined) {
      guardia.empresaContratista = dto.id_empresa_contratista
        ? await this.empresaDelCondominio(
            dto.id_empresa_contratista,
            condominioId,
          )
        : null;
    }
    if (dto.id_usuario !== undefined) {
      guardia.usuario = dto.id_usuario
        ? await this.usuarioDelCondominio(dto.id_usuario, condominioId)
        : null;
    }

    try {
      await this.guardarConAcceso(
        guardia,
        condominioId,
        estabaInactivo && guardia.activo,
      );
      return await this.findOne(id, condominioId);
    } catch (error: any) {
      return this.traducirErrorBd(error, 'actualizar');
    }
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const guardia = await this.findOne(id, condominioId);
    guardia.activo = false;
    try {
      await this.guardarConAcceso(guardia, condominioId);
    } catch (error: any) {
      this.traducirErrorBd(error, 'eliminar');
    }
  }
}
