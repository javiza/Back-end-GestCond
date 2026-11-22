import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Turno } from './turno.entity';
import { CreateTurnoDto } from './dto/create-turno.dto';
import { CerrarTurnoDto } from './dto/cerrar-turno.dto';
import { UpdateTurnoDto } from './dto/update-turno.dto';
import { Guardia } from '../guardias/guardia.entity';

/** Fecha/hora actual en Chile, como Date "ingenuo" (el campo es timestamp sin zona). */
function ahoraChile(): Date {
  return new Date(new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T'));
}

@Injectable()
export class TurnosService {
  constructor(
    @InjectRepository(Turno)
    private readonly repo: Repository<Turno>,

    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,
  ) {}

  /** El guardia debe existir y ser del condominio. */
  private async guardiaDelCondominio(id: number, condominioId: number): Promise<Guardia> {
    const guardia = await this.guardiasRepo.findOne({ where: { id, condominio_id: condominioId } });
    if (!guardia) throw new NotFoundException(`No se encontró un guardia con ID ${id}.`);
    return guardia;
  }

  /**
   * Inicia un turno. Si quien llama es un guardia (tiene id_guardia en el token) el turno es SIEMPRE
   * suyo, aunque el cuerpo traiga otro id; un administrador debe indicar id_guardia.
   */
  async create(dto: CreateTurnoDto, condominioId: number, idGuardiaToken: number | null = null): Promise<Turno> {
    const idGuardia = idGuardiaToken ?? dto.id_guardia;
    if (!idGuardia) {
      throw new BadRequestException('Debe indicar el guardia que inicia el turno.');
    }
    const guardia = await this.guardiaDelCondominio(idGuardia, condominioId);

    const guardado = await this.repo.save(
      this.repo.create({
        observacion_inicio: dto.observacion_inicio,
        guardia,
        condominio_id: condominioId,
        fecha_hora_inicio: ahoraChile(),
      }),
    );

    return this.findOne(guardado.id, condominioId);
  }

  // Cerrar turno (término)
  async cerrarTurno(id: number, dto: CerrarTurnoDto, condominioId: number): Promise<Turno> {
    const turno = await this.findOne(id, condominioId);
    turno.observacion_termino = dto.observacion_termino;
    turno.fecha_hora_termino = ahoraChile();
    return this.repo.save(turno);
  }

  // Listar los turnos del condominio
  async findAll(condominioId: number): Promise<Turno[]> {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['guardia'],
      order: { fecha_hora_inicio: 'DESC' },
    });
  }

  // Buscar un turno específico dentro del condominio
  async findOne(id: number, condominioId: number): Promise<Turno> {
    const turno = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['guardia'],
    });
    if (!turno) throw new NotFoundException('Turno no encontrado.');
    return turno;
  }

  // Actualizar turno (uso administrativo). Solo campos editables: nunca condominio_id.
  async update(id: number, dto: UpdateTurnoDto, condominioId: number): Promise<Turno> {
    const turno = await this.findOne(id, condominioId);

    if (dto.id_guardia) {
      turno.guardia = await this.guardiaDelCondominio(dto.id_guardia, condominioId);
      turno.id_guardia = dto.id_guardia;
    }
    if (dto.observacion_inicio !== undefined) turno.observacion_inicio = dto.observacion_inicio;
    if (dto.observacion_termino !== undefined) turno.observacion_termino = dto.observacion_termino;

    return this.repo.save(turno);
  }

  // Eliminar turno
  async remove(id: number, condominioId: number): Promise<void> {
    const turno = await this.findOne(id, condominioId);
    await this.repo.remove(turno);
  }
}
