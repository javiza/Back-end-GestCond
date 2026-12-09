import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { EstadoTrabajo, Trabajo } from './entities/trabajo.entity';
import { TrabajosWhatsappService } from './trabajos-whatsapp.service';
import { CreateTrabajoDto } from './dto/create-trabajo.dto';
import { UpdateTrabajoDto } from './dto/update-trabajo.dto';
import { PersonalInterno } from '../personal-interno/entities/personal-interno.entity';

@Injectable()
export class TrabajosService {
  constructor(
    @InjectRepository(Trabajo)
    private readonly repo: Repository<Trabajo>,

    @InjectRepository(PersonalInterno)
    private readonly personalRepo: Repository<PersonalInterno>,

    private readonly whatsapp: TrabajosWhatsappService,
  ) {}

  private nuevoToken(): string {
    return randomBytes(8).toString('hex');
  }

  /** El personal debe existir y ser del condominio. */
  private async personalDelCondominio(
    id: number,
    condominioId: number,
  ): Promise<PersonalInterno> {
    const personal = await this.personalRepo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!personal)
      throw new NotFoundException('Personal interno no encontrado');
    return personal;
  }

  async create(dto: CreateTrabajoDto, condominioId: number): Promise<Trabajo> {
    const personal = await this.personalDelCondominio(
      dto.id_personal_interno,
      condominioId,
    );

    const nuevoTrabajo = this.repo.create({
      trabajo_realizado: dto.trabajo_realizado,
      fecha_inicio: dto.fecha_inicio ? new Date(dto.fecha_inicio) : new Date(),
      fecha_termino: dto.fecha_termino
        ? new Date(dto.fecha_termino)
        : undefined,
      personal_interno: personal,
      condominio_id: condominioId,
      token: this.nuevoToken(),
    });

    try {
      const guardado = await this.repo.save(nuevoTrabajo);
      if (dto.notificar !== false)
        await this.whatsapp.avisar(condominioId, guardado.id);
      return await this.findOne(guardado.id, condominioId);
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

    if (!trabajo)
      throw new NotFoundException(`Trabajo con ID ${id} no encontrado`);
    return trabajo;
  }

  async update(
    id: number,
    dto: UpdateTrabajoDto,
    condominioId: number,
  ): Promise<Trabajo> {
    const trabajo = await this.findOne(id, condominioId);

    const reasignado =
      !!dto.id_personal_interno &&
      dto.id_personal_interno !== trabajo.personal_interno?.id;
    if (dto.id_personal_interno) {
      trabajo.personal_interno = await this.personalDelCondominio(
        dto.id_personal_interno,
        condominioId,
      );
    }
    if (reasignado) {
      // Otro trabajador: la respuesta anterior ya no vale y se le avisa a él.
      trabajo.estado = EstadoTrabajo.ASIGNADO;
      trabajo.observacion_trabajador = null;
      trabajo.fecha_respuesta = null;
      trabajo.esperando_observacion = false;
      trabajo.recordatorio_enviado = false;
      trabajo.aviso_estado = 'SIN_ENVIAR';
      trabajo.aviso_error = null;
      trabajo.token = this.nuevoToken();
    }
    // Solo campos editables: nunca condominio_id ni el id de la fila.
    if (dto.trabajo_realizado !== undefined)
      trabajo.trabajo_realizado = dto.trabajo_realizado;
    if (dto.fecha_inicio) trabajo.fecha_inicio = new Date(dto.fecha_inicio);
    if (dto.fecha_termino) trabajo.fecha_termino = new Date(dto.fecha_termino);
    if (dto.estado !== undefined && !reasignado) {
      trabajo.estado = dto.estado;
      trabajo.esperando_observacion = false;
    }

    await this.repo.save(trabajo);
    // Solo se vuelve a avisar si cambió el trabajador o el administrador lo pide.
    if (dto.notificar ?? reasignado)
      await this.whatsapp.avisar(condominioId, id);
    return this.findOne(id, condominioId);
  }

  /** Reenvía el aviso (por ejemplo, cuando quedó pendiente o falló). */
  async reenviar(id: number, condominioId: number): Promise<Trabajo> {
    await this.findOne(id, condominioId);
    await this.whatsapp.avisar(condominioId, id);
    return this.findOne(id, condominioId);
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const trabajo = await this.findOne(id, condominioId);
    await this.repo.remove(trabajo);
  }
}
