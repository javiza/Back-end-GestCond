import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { Ronda } from './ronda.entity';
import { CreateRondaDto } from './dto/create-ronda.dto';
import { UpdateRondaDto } from './dto/update-ronda.dto';
import { Turno } from '../turnos/turno.entity';

@Injectable()
export class RondasService {
  constructor(
    @InjectRepository(Ronda)
    private readonly repo: Repository<Ronda>,

    @InjectRepository(Turno)
    private readonly turnosRepo: Repository<Turno>,
  ) {}

  // Listar las rondas del condominio con el turno y guardia asociados
  findAll(condominioId: number) {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['turno', 'turno.guardia'],
      order: { fecha_hora_inicio: 'DESC' },
    });
  }

  // Buscar una ronda específica dentro del condominio
  async findOne(id: number, condominioId: number) {
    const ronda = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['turno', 'turno.guardia'],
    });
    if (!ronda) throw new NotFoundException('Ronda no encontrada');
    return ronda;
  }

  /** Crea una ronda asociada al turno abierto del guardia autenticado, en su condominio. */
  async create(dto: CreateRondaDto, condominioId: number, idGuardia: number | null): Promise<Ronda> {
    if (!idGuardia) {
      throw new BadRequestException('El usuario autenticado no está asociado a un guardia.');
    }

    // Turno abierto DE ESTE guardia (antes tomaba el último turno abierto de toda la BD).
    const turnoActivo = await this.turnosRepo.findOne({
      where: { observacion_termino: IsNull(), id_guardia: idGuardia, condominio_id: condominioId },
      relations: ['guardia'],
      order: { fecha_hora_inicio: 'DESC' },
    });

    if (!turnoActivo) {
      throw new BadRequestException('No hay un turno activo de guardia en este momento.');
    }

    const fechaChile = new Date(
      new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T'),
    );

    const nueva = this.repo.create({
      observacion_ronda: dto.observacion_ronda,
      turno: turnoActivo,
      condominio_id: condominioId,
      fecha_hora_inicio: fechaChile,
      fecha_hora_termino: fechaChile, // Se inicia igual, y luego se actualizará
    });

    return this.repo.save(nueva);
  }

  // Actualizar una ronda existente (solo la observación)
  async update(id: number, dto: UpdateRondaDto, condominioId: number) {
    const ronda = await this.findOne(id, condominioId);
    ronda.observacion_ronda = dto.observacion_ronda ?? ronda.observacion_ronda;
    return this.repo.save(ronda);
  }

  // Eliminar una ronda
  async remove(id: number, condominioId: number) {
    const ronda = await this.findOne(id, condominioId);
    return this.repo.remove(ronda);
  }
}
