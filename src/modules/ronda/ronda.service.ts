import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { Ronda } from './entities/ronda.entity';
import { CreateRondaDto } from './dto/create-ronda.dto';
import { UpdateRondaDto } from './dto/update-ronda.dto';
import { Turno } from '../turnos/entities/turno.entity';
import { turnoComoRondero } from '../turnos/guardia-ronda';

@Injectable()
export class RondasService {
  constructor(
    @InjectRepository(Ronda)
    private readonly repo: Repository<Ronda>,

    @InjectRepository(Turno)
    private readonly turnosRepo: Repository<Turno>,
  ) {}

  // Listar las rondas del condominio con el turno y guardia asociados
  findAll(condominioId: number, idTurno?: number) {
    return this.repo.find({
      where: {
        condominio_id: condominioId,
        ...(idTurno ? { turno: { id: idTurno } } : {}),
      },
      relations: ['turno', 'turno.guardia', 'guardia'],
      order: { fecha_hora_inicio: 'DESC' },
    });
  }

  // Buscar una ronda específica dentro del condominio
  async findOne(id: number, condominioId: number) {
    const ronda = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['turno', 'turno.guardia', 'guardia'],
    });
    if (!ronda) throw new NotFoundException('Ronda no encontrada');
    return ronda;
  }

  /** Crea una ronda asociada al turno abierto del guardia autenticado, en su condominio. */
  async create(
    dto: CreateRondaDto,
    condominioId: number,
    idGuardia: number | null,
  ): Promise<Ronda> {
    if (!idGuardia) {
      throw new BadRequestException(
        'El usuario autenticado no está asociado a un guardia.',
      );
    }

    // Turno abierto DE ESTE guardia (antes tomaba el último turno abierto de toda la BD).
    let turnoActivo = await this.turnosRepo.findOne({
      where: {
        observacion_termino: IsNull(),
        id_guardia: idGuardia,
        condominio_id: condominioId,
      },
      relations: ['guardia', 'guardias_apoyo'],
      order: { fecha_hora_inicio: 'DESC' },
    });

    // El guardia de ronda registra en el turno donde fue asignado, y solo a su propio nombre
    let esRondero = false;
    if (!turnoActivo) {
      const idTurno = await turnoComoRondero(
        this.turnosRepo,
        idGuardia,
        condominioId,
      );
      if (idTurno) {
        turnoActivo = await this.turnosRepo.findOne({
          where: { id: idTurno, condominio_id: condominioId },
          relations: ['guardia', 'guardias_apoyo'],
        });
        esRondero = true;
      }
    }

    if (!turnoActivo) {
      throw new BadRequestException(
        'No hay un turno activo de guardia en este momento.',
      );
    }

    // Quien hace la ronda debe ser parte del turno: el guardia a cargo o uno de apoyo.
    const integrantes = [
      ...(turnoActivo.guardia ? [turnoActivo.guardia] : []),
      ...(turnoActivo.guardias_apoyo ?? []),
    ];
    const idQuienHace = esRondero ? idGuardia : (dto.id_guardia ?? idGuardia);
    const quienHace = integrantes.find((g) => g.id === idQuienHace);
    if (!quienHace) {
      throw new BadRequestException(
        'El guardia de la ronda debe ser parte del turno en curso.',
      );
    }

    const fechaChile = new Date(
      new Date()
        .toLocaleString('sv-SE', { timeZone: 'America/Santiago' })
        .replace(' ', 'T'),
    );

    const nueva = this.repo.create({
      observacion_ronda: dto.observacion_ronda,
      turno: turnoActivo,
      guardia: quienHace,
      condominio_id: condominioId,
      fecha_hora_inicio: fechaChile,
      fecha_hora_termino: fechaChile, // Se inicia igual, y luego se actualizará
    });

    return this.repo.save(nueva);
  }

  // Actualizar una ronda existente (solo la observación)
  async update(
    id: number,
    dto: UpdateRondaDto,
    condominioId: number,
    idGuardia: number | null = null,
  ) {
    const ronda = await this.findOne(id, condominioId);
    // Quien hizo la ronda o el guardia a cargo de ese turno.
    if (
      idGuardia !== null &&
      ronda.guardia?.id !== idGuardia &&
      ronda.turno?.id_guardia !== idGuardia
    ) {
      throw new ForbiddenException(
        'No puedes modificar la ronda de otro guardia.',
      );
    }
    ronda.observacion_ronda = dto.observacion_ronda ?? ronda.observacion_ronda;
    return this.repo.save(ronda);
  }

  // Eliminar una ronda
  async remove(id: number, condominioId: number) {
    const ronda = await this.findOne(id, condominioId);
    return this.repo.remove(ronda);
  }
}
