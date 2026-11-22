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
import { Vehiculo } from './vehiculo.entity';
import { CreateVehiculoDto } from './dto/create-vehiculo.dto';
import { UpdateVehiculoDto } from './dto/update-vehiculo.dto';
import { Casa } from '../casas/casa.entity';
import { Residente } from '../residentes/residente.entity';
import { Familiar } from '../familiares/entities/familiare.entity';

const RELACIONES = ['casa', 'residente', 'familiar'];

@Injectable()
export class VehiculosService {
  private readonly logger = new Logger(VehiculosService.name);

  constructor(
    @InjectRepository(Vehiculo)
    private readonly vehiculosRepo: Repository<Vehiculo>,
    @InjectRepository(Casa)
    private readonly casasRepo: Repository<Casa>,
    @InjectRepository(Residente)
    private readonly residentesRepo: Repository<Residente>,
    @InjectRepository(Familiar)
    private readonly familiaresRepo: Repository<Familiar>,
  ) {}

  /** Casa, residente y familiar indicados deben pertenecer al condominio del que registra. */
  private async validarRelaciones(
    ids: { id_casa?: number; id_residente?: number; id_familiar?: number },
    condominioId: number,
  ) {
    if (ids.id_casa) {
      const casa = await this.casasRepo.findOne({ where: { id: ids.id_casa, condominio_id: condominioId } });
      if (!casa) throw new BadRequestException(`La casa ${ids.id_casa} no existe en tu condominio`);
    }
    if (ids.id_residente) {
      const r = await this.residentesRepo.findOne({
        where: { id: ids.id_residente, condominio_id: condominioId },
      });
      if (!r) throw new BadRequestException(`El residente ${ids.id_residente} no existe en tu condominio`);
    }
    if (ids.id_familiar) {
      const f = await this.familiaresRepo.findOne({
        where: { id: ids.id_familiar, condominio_id: condominioId },
      });
      if (!f) throw new BadRequestException(`El familiar ${ids.id_familiar} no existe en tu condominio`);
    }
  }

  async create(dto: CreateVehiculoDto, condominioId: number): Promise<Vehiculo> {
    if ((!!dto.id_residente && !!dto.id_familiar) || (!dto.id_residente && !dto.id_familiar)) {
      throw new ConflictException('Debe seleccionar UN dueño: residente o familiar.');
    }
    await this.validarRelaciones(dto, condominioId);

    try {
      const nuevo = this.vehiculosRepo.create({
        patente: dto.patente,
        marca: dto.marca,
        modelo: dto.modelo,
        color: dto.color,
        tipo_vehiculo: dto.tipo_vehiculo,
        condominio_id: condominioId,
        casa: { id: dto.id_casa } as any,
        residente: dto.id_residente ? ({ id: dto.id_residente } as any) : null,
        familiar: dto.id_familiar ? ({ id: dto.id_familiar } as any) : null,
      });
      return await this.vehiculosRepo.save(nuevo);
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error.code === '23505') {
        throw new ConflictException('Patente ya registrada.');
      }
      this.logger.error(`Error registrando vehículo: ${error?.message}`, error?.stack);
      throw new InternalServerErrorException('Error registrando vehículo.');
    }
  }

  async findAll(condominioId: number): Promise<Vehiculo[]> {
    return this.vehiculosRepo.find({
      where: { condominio_id: condominioId },
      relations: RELACIONES,
      order: { id: 'ASC' },
    });
  }

  async findOne(id: number, condominioId: number): Promise<Vehiculo> {
    const vehiculo = await this.vehiculosRepo.findOne({
      where: { id, condominio_id: condominioId },
      relations: RELACIONES,
    });
    if (!vehiculo) {
      throw new NotFoundException('Vehículo no encontrado.');
    }
    return vehiculo;
  }

  async update(id: number, dto: UpdateVehiculoDto, condominioId: number): Promise<Vehiculo> {
    const vehiculo = await this.findOne(id, condominioId);
    const { id_casa, id_residente, id_familiar, ...campos } = dto;

    await this.validarRelaciones({ id_casa, id_residente, id_familiar }, condominioId);

    Object.assign(vehiculo, campos);
    if (id_casa) {
      vehiculo.casa = { id: id_casa } as any;
    }
    if (id_residente) {
      vehiculo.residente = { id: id_residente } as any;
      vehiculo.familiar = null;
    }
    if (id_familiar) {
      vehiculo.familiar = { id: id_familiar } as any;
      vehiculo.residente = null;
    }

    try {
      return await this.vehiculosRepo.save(vehiculo);
    } catch (error: any) {
      if (error.code === '23505') {
        throw new ConflictException('Patente ya registrada.');
      }
      throw error;
    }
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const vehiculo = await this.findOne(id, condominioId);
    await this.vehiculosRepo.remove(vehiculo);
  }
}
