import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Casa } from './entities/casa.entity';
import { CreateCasaDto } from './dto/create-casa.dto';
import { UpdateCasaDto } from './dto/update-casa.dto';

@Injectable()
export class CasasService {
  constructor(
    @InjectRepository(Casa)
    private readonly repo: Repository<Casa>,
  ) {}

  // Listar las casas del condominio (ordenadas por dirección)
  findAll(condominioId: number) {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['residentes', 'vehiculos'],
      order: { direccion: 'ASC' },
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

  /** La dirección identifica a la casa: no puede repetirse en el condominio (sin distinguir mayúsculas). */
  private async validarDireccionLibre(
    direccion: string,
    condominioId: number,
    exceptoId?: number,
  ) {
    const qb = this.repo
      .createQueryBuilder('c')
      .where('c.condominio_id = :condominioId', { condominioId })
      .andWhere('LOWER(TRIM(c.direccion)) = LOWER(TRIM(:direccion))', {
        direccion,
      });
    if (exceptoId) qb.andWhere('c.id <> :exceptoId', { exceptoId });
    if (await qb.getExists()) {
      throw new BadRequestException(
        `Ya existe una casa con la dirección ${direccion}`,
      );
    }
  }

  async create(dto: CreateCasaDto, condominioId: number) {
    await this.validarDireccionLibre(dto.direccion, condominioId);

    const nueva = this.repo.create({ ...dto, condominio_id: condominioId });
    return await this.repo.save(nueva);
  }

  async update(id: number, dto: UpdateCasaDto, condominioId: number) {
    const casa = await this.findOne(id, condominioId);

    if (dto.direccion) {
      await this.validarDireccionLibre(dto.direccion, condominioId, casa.id);
    }

    Object.assign(casa, dto);
    return await this.repo.save(casa);
  }

  async remove(id: number, condominioId: number) {
    const casa = await this.findOne(id, condominioId);
    return await this.repo.remove(casa);
  }
}
