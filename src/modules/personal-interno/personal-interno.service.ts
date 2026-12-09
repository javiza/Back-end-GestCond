import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PersonalInterno } from './entities/personal-interno.entity';
import { CreatePersonalInternoDto } from './dto/create-personal-interno.dto';
import { UpdatePersonalInternoDto } from './dto/update-personal-interno.dto';
import { normalizarTelefono } from '../trabajos/telefono.util';
import { EmpresaContratista } from '../empresas-contratistas/entities/empresa-contratista.entity';

@Injectable()
export class PersonalInternoService {
  constructor(
    @InjectRepository(PersonalInterno)
    private readonly repo: Repository<PersonalInterno>,
    @InjectRepository(EmpresaContratista)
    private readonly empresaRepo: Repository<EmpresaContratista>,
  ) {}

  /** Formato de almacenamiento histórico: sin puntos ni guion, DV en mayúscula. */
  private normalizarRut(rut: string): string {
    return rut.replace(/\./g, '').replace(/-/g, '').toUpperCase();
  }

  /** La empresa debe existir y ser del mismo condominio. */
  private async empresaDelCondominio(
    id: number,
    condominioId: number,
  ): Promise<EmpresaContratista> {
    const empresa = await this.empresaRepo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!empresa)
      throw new NotFoundException(
        `La empresa contratista con ID ${id} no existe.`,
      );
    return empresa;
  }

  private traducirErrorBd(error: any): never {
    if (error instanceof HttpException) throw error;
    if (error?.code === '23505')
      throw new ConflictException(
        'Ya existe personal con ese RUT en este condominio.',
      );
    // El trigger de integridad multi-tenant rechaza vínculos entre condominios distintos
    if (error?.code === 'P0001' || error?.code === '23503') {
      throw new BadRequestException(
        'La empresa indicada no pertenece a tu condominio.',
      );
    }
    throw error;
  }

  findAll(condominioId: number) {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['empresa_contratista'],
      order: { id: 'DESC' },
    });
  }

  async findOne(id: number, condominioId: number) {
    const persona = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['empresa_contratista'],
    });

    if (!persona) throw new NotFoundException('Personal no encontrado');
    return persona;
  }

  async create(dto: CreatePersonalInternoDto, condominioId: number) {
    if (dto.id_empresa_contratista) {
      await this.empresaDelCondominio(dto.id_empresa_contratista, condominioId);
    }

    const rut = this.normalizarRut(dto.rut);
    const existente = await this.repo.findOne({
      where: { rut, condominio_id: condominioId },
    });
    if (existente)
      throw new ConflictException(
        'Ya existe personal con ese RUT en este condominio.',
      );

    try {
      const guardado = await this.repo.save(
        this.repo.create({
          nombre: dto.nombre.trim(),
          rut,
          cargo: dto.cargo.trim(),
          telefono: dto.telefono?.trim()
            ? normalizarTelefono(dto.telefono)
            : null,
          activo: dto.activo ?? true,
          id_empresa_contratista: dto.id_empresa_contratista ?? null,
          condominio_id: condominioId,
        }),
      );
      return await this.findOne(guardado.id, condominioId);
    } catch (error) {
      return this.traducirErrorBd(error);
    }
  }

  async update(
    id: number,
    dto: UpdatePersonalInternoDto,
    condominioId: number,
  ) {
    const persona = await this.findOne(id, condominioId);

    if (dto.nombre !== undefined) persona.nombre = dto.nombre.trim();
    if (dto.cargo !== undefined) persona.cargo = dto.cargo.trim();
    if (dto.activo !== undefined) persona.activo = dto.activo;
    if (dto.telefono !== undefined)
      persona.telefono = dto.telefono?.trim()
        ? normalizarTelefono(dto.telefono)
        : null;

    if (dto.rut !== undefined) {
      const rut = this.normalizarRut(dto.rut);
      if (rut !== persona.rut) {
        const repetido = await this.repo.findOne({
          where: { rut, condominio_id: condominioId },
        });
        if (repetido)
          throw new ConflictException(
            'Ya existe personal con ese RUT en este condominio.',
          );
        persona.rut = rut;
      }
    }

    if (dto.id_empresa_contratista) {
      persona.empresa_contratista = await this.empresaDelCondominio(
        dto.id_empresa_contratista,
        condominioId,
      );
      persona.id_empresa_contratista = dto.id_empresa_contratista;
    }

    try {
      await this.repo.save(persona);
      return await this.findOne(id, condominioId);
    } catch (error) {
      return this.traducirErrorBd(error);
    }
  }

  async toggleActivo(id: number, activo: boolean, condominioId: number) {
    const persona = await this.findOne(id, condominioId);
    persona.activo = activo;
    return await this.repo.save(persona);
  }

  async remove(id: number, condominioId: number) {
    const persona = await this.findOne(id, condominioId);
    return await this.repo.remove(persona);
  }
}
