import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Trabajo } from './trabajo.entity';
import { CreateTrabajoDto } from './dto/create-trabajo.dto';
import { UpdateTrabajoDto } from './dto/update-trabajo.dto';
import { PersonalInterno } from '../personal-interno/personal-interno.entity';

@Injectable()
export class TrabajosService {
  constructor(
    @InjectRepository(Trabajo)
    private readonly repo: Repository<Trabajo>,

    @InjectRepository(PersonalInterno)
    private readonly personalRepo: Repository<PersonalInterno>,
  ) {}

  /** El personal debe existir y ser del condominio. */
  private async personalDelCondominio(id: number, condominioId: number): Promise<PersonalInterno> {
    const personal = await this.personalRepo.findOne({ where: { id, condominio_id: condominioId } });
    if (!personal) throw new NotFoundException('Personal interno no encontrado');
    return personal;
  }

  async create(dto: CreateTrabajoDto, condominioId: number): Promise<Trabajo> {
    const personal = await this.personalDelCondominio(dto.id_personal_interno, condominioId);

    const nuevoTrabajo = this.repo.create({
      trabajo_realizado: dto.trabajo_realizado,
      fecha_inicio: dto.fecha_inicio ? new Date(dto.fecha_inicio) : new Date(),
      fecha_termino: dto.fecha_termino ? new Date(dto.fecha_termino) : undefined,
      personal_interno: personal,
      condominio_id: condominioId,
    });

    try {
      return await this.repo.save(nuevoTrabajo);
    } catch (e) {
      if (e.code === '23505') {
        throw new ConflictException('Trabajo duplicado o datos inválidos');
      }
      throw e;
    }
  }

  async findAll(condominioId: number): Promise<Trabajo[]> {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['personal_interno'],
      order: { id: 'DESC' },
    });
  }

  async findOne(id: number, condominioId: number): Promise<Trabajo> {
    const trabajo = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['personal_interno'],
    });

    if (!trabajo) throw new NotFoundException(`Trabajo con ID ${id} no encontrado`);
    return trabajo;
  }

  async update(id: number, dto: UpdateTrabajoDto, condominioId: number): Promise<Trabajo> {
    const trabajo = await this.findOne(id, condominioId);

    if (dto.id_personal_interno) {
      trabajo.personal_interno = await this.personalDelCondominio(dto.id_personal_interno, condominioId);
    }
    // Solo campos editables: nunca condominio_id ni el id de la fila.
    if (dto.trabajo_realizado !== undefined) trabajo.trabajo_realizado = dto.trabajo_realizado;
    if (dto.fecha_inicio) trabajo.fecha_inicio = new Date(dto.fecha_inicio);
    if (dto.fecha_termino) trabajo.fecha_termino = new Date(dto.fecha_termino);

    return await this.repo.save(trabajo);
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const trabajo = await this.findOne(id, condominioId);
    await this.repo.remove(trabajo);
  }
}
