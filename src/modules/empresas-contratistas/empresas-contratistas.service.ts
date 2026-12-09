import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmpresaContratista } from './entities/empresa-contratista.entity';
import { CreateEmpresaContratistaDto } from './dto/create-empresa-contratista.dto';
import { UpdateEmpresaContratistaDto } from './dto/update-empresa-contratista.dto';

@Injectable()
export class EmpresasContratistasService {
  constructor(
    @InjectRepository(EmpresaContratista)
    private readonly repo: Repository<EmpresaContratista>,
  ) {}

  private formatRut(rut: string): string | null {
    if (!rut) return null;
    let clean = rut.replace(/\./g, '').toUpperCase().trim();
    if (!clean.includes('-') && clean.length >= 2) {
      clean = `${clean.slice(0, -1)}-${clean.slice(-1)}`;
    }
    if (!/^[0-9]{7,8}-[0-9K]$/.test(clean)) {
      throw new BadRequestException(
        'El formato del RUT no es válido. Ejemplo: 12345678-9',
      );
    }
    return clean;
  }

  async findAll(condominioId: number): Promise<EmpresaContratista[]> {
    return await this.repo.find({
      where: { condominio_id: condominioId },
      order: { id: 'DESC' },
    });
  }

  async findOne(id: number, condominioId: number): Promise<EmpresaContratista> {
    const empresa = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!empresa) {
      throw new NotFoundException(
        `Empresa contratista con ID ${id} no encontrada`,
      );
    }
    return empresa;
  }

  async create(
    dto: CreateEmpresaContratistaDto,
    condominioId: number,
  ): Promise<EmpresaContratista> {
    try {
      const rutLimpio = dto.rut ? this.formatRut(dto.rut) : null;

      if (rutLimpio) {
        const existente = await this.repo.findOne({
          where: { rut: rutLimpio, condominio_id: condominioId },
        });
        if (existente)
          throw new ConflictException(
            'Ya existe una empresa con ese RUT en este condominio.',
          );
      }

      const nueva = this.repo.create({
        nombre_encargado: dto.nombre_encargado,
        nombre_empresa: dto.nombre_empresa,
        rubro: dto.rubro,
        telefono: dto.telefono,
        email: dto.email,
        rut: rutLimpio,
        condominio_id: condominioId,
      });

      return await this.repo.save(nueva);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException
      )
        throw error;
      if (error?.code === '23505') {
        throw new ConflictException(
          'Ya existe una empresa con ese RUT en este condominio.',
        );
      }
      throw new InternalServerErrorException('No se pudo registrar la empresa');
    }
  }

  async update(
    id: number,
    dto: UpdateEmpresaContratistaDto,
    condominioId: number,
  ): Promise<EmpresaContratista> {
    const empresa = await this.findOne(id, condominioId);

    const rutLimpio = dto.rut ? this.formatRut(dto.rut) : empresa.rut;
    if (rutLimpio && rutLimpio !== empresa.rut) {
      const repetida = await this.repo.findOne({
        where: { rut: rutLimpio, condominio_id: condominioId },
      });
      if (repetida)
        throw new ConflictException(
          'Ya existe una empresa con ese RUT en este condominio.',
        );
    }

    if (dto.activa === false && empresa.activa) {
      empresa.fecha_termino = new Date();
    }

    // Solo campos editables: nunca condominio_id.
    const { nombre_encargado, nombre_empresa, rubro, telefono, email, activa } =
      dto;
    Object.assign(
      empresa,
      Object.fromEntries(
        Object.entries({
          nombre_encargado,
          nombre_empresa,
          rubro,
          telefono,
          email,
          activa,
        }).filter(([, v]) => v !== undefined),
      ),
      { rut: rutLimpio },
    );

    try {
      return await this.repo.save(empresa);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException
      )
        throw error;
      if (error?.code === '23505') {
        throw new ConflictException(
          'Ya existe una empresa con ese RUT en este condominio.',
        );
      }
      throw new InternalServerErrorException(
        'No se pudo actualizar la empresa',
      );
    }
  }

  async toggleActiva(
    id: number,
    activa: boolean,
    condominioId: number,
  ): Promise<EmpresaContratista> {
    const empresa = await this.findOne(id, condominioId);

    if (empresa.activa === activa) {
      throw new BadRequestException(
        `La empresa ya se encuentra en estado ${activa ? 'activo' : 'inactivo'}`,
      );
    }

    empresa.activa = activa;
    empresa.fecha_termino = activa ? null : new Date();

    return await this.repo.save(empresa);
  }

  async remove(id: number, condominioId: number): Promise<{ message: string }> {
    const empresa = await this.findOne(id, condominioId);

    if (!empresa.activa) {
      throw new BadRequestException(
        `La empresa con ID ${id} ya está inactiva.`,
      );
    }

    empresa.activa = false;
    empresa.fecha_termino = new Date();

    await this.repo.save(empresa);

    return {
      message: `Empresa contratista con ID ${id} desactivada correctamente.`,
    };
  }
}
