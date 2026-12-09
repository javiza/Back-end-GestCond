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
import { Familiar } from './entities/familiare.entity';
import { Residente } from '../residentes/entities/residente.entity';
import { CreateFamiliareDto } from './dto/create-familiare.dto';
import { UpdateFamiliareDto } from './dto/update-familiare.dto';

@Injectable()
export class FamiliaresService {
  private readonly logger = new Logger(FamiliaresService.name);

  constructor(
    @InjectRepository(Familiar)
    private repo: Repository<Familiar>,
    @InjectRepository(Residente)
    private residentesRepo: Repository<Residente>,
  ) {}

  /** El residente debe ser del mismo condominio (evita colgar familiares de residentes ajenos). */
  private async validarResidente(idResidente: number, condominioId: number) {
    const residente = await this.residentesRepo.findOne({
      where: { id: idResidente, condominio_id: condominioId },
    });
    if (!residente) {
      throw new BadRequestException(
        `El residente ${idResidente} no existe en tu condominio`,
      );
    }
  }

  async create(dto: CreateFamiliareDto, condominioId: number) {
    await this.validarResidente(dto.id_residente, condominioId);
    try {
      const nuevo = this.repo.create({
        nombre: dto.nombre,
        rut: dto.rut,
        parentesco: dto.parentesco,
        telefono: dto.telefono,
        email: dto.email,
        condominio_id: condominioId,
        residente: { id: dto.id_residente },
      });
      return await this.repo.save(nuevo);
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error.code === '23505') {
        throw new ConflictException('RUT ya registrado.');
      }
      this.logger.error(
        `Error creando familiar: ${error?.message}`,
        error?.stack,
      );
      throw new InternalServerErrorException('Error creando familiar.');
    }
  }

  findAll(condominioId: number) {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: { residente: { casa: true } },
      order: { id: 'ASC' },
    });
  }

  async findOne(id: number, condominioId: number) {
    const familiar = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: { residente: { casa: true } },
    });
    if (!familiar) {
      throw new NotFoundException('Familiar no encontrado.');
    }
    return familiar;
  }

  async update(id: number, dto: UpdateFamiliareDto, condominioId: number) {
    const familiar = await this.findOne(id, condominioId);
    const { id_residente, ...rest } = dto;

    if (id_residente) {
      await this.validarResidente(id_residente, condominioId);
    }
    Object.assign(familiar, rest);
    if (id_residente) {
      familiar.residente = { id: id_residente } as any;
    }

    try {
      return await this.repo.save(familiar);
    } catch (error: any) {
      if (error.code === '23505') {
        throw new ConflictException('RUT ya registrado.');
      }
      throw error;
    }
  }

  async remove(id: number, condominioId: number) {
    const familiar = await this.findOne(id, condominioId);
    await this.repo.remove(familiar);
  }
}
