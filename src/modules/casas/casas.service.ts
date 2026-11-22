import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Casa } from './casa.entity';
import { CreateCasaDto } from './dto/create-casa.dto';
import { UpdateCasaDto } from './dto/update-casa.dto';

@Injectable()
export class CasasService {
  constructor(
    @InjectRepository(Casa)
    private readonly repo: Repository<Casa>,
  ) {}

  // Listar las casas del condominio (ordenadas por número)
  findAll(condominioId: number) {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['residentes', 'vehiculos'],
      order: { numero: 'ASC' },
    });
  }

  // Buscar una casa por ID dentro del condominio
  async findOne(id: number, condominioId: number) {
    const casa = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['residentes', 'vehiculos'],
    });
    if (!casa) throw new NotFoundException(`La casa con ID ${id} no existe`);
    return casa;
  }

  async create(dto: CreateCasaDto, condominioId: number) {
    const existe = await this.repo.findOne({
      where: { numero: dto.numero, condominio_id: condominioId },
    });
    if (existe) {
      throw new BadRequestException(`Ya existe una casa con número ${dto.numero}`);
    }

    const nueva = this.repo.create({ ...dto, condominio_id: condominioId });
    return await this.repo.save(nueva);
  }

  async update(id: number, dto: UpdateCasaDto, condominioId: number) {
    const casa = await this.findOne(id, condominioId);

    if (dto.numero && dto.numero !== casa.numero) {
      const repetida = await this.repo.findOne({
        where: { numero: dto.numero, condominio_id: condominioId },
      });
      if (repetida) {
        throw new BadRequestException(`El número ${dto.numero} ya está asignado a otra casa`);
      }
    }

    Object.assign(casa, dto);
    return await this.repo.save(casa);
  }

  async remove(id: number, condominioId: number) {
    const casa = await this.findOne(id, condominioId);
    return await this.repo.remove(casa);
  }
}
