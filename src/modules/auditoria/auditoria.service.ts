import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, Like } from 'typeorm';
import { Auditoria } from './entities/auditoria.entity';
import type { EntityManager } from 'typeorm';

/** Convierte un texto a Date o responde 400 (antes una fecha inválida terminaba en error 500). */
function fechaValida(texto: string, campo: string): Date {
  const d = new Date(texto);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(
      `El valor de "${campo}" no es una fecha válida.`,
    );
  }
  return d;
}

/**
 * Auditoría por condominio. Un administrador solo ve los eventos de SU condominio: los eventos
 * de plataforma (condominio_id NULL, p. ej. altas de usuarios) y los de otros condominios quedan
 * fuera porque todas las consultas comparan condominio_id por igualdad.
 */
@Injectable()
export class AuditoriaService {
  constructor(
    @InjectRepository(Auditoria)
    private readonly repo: Repository<Auditoria>,
  ) {}

  /**
   * Registra un evento de negocio (p. ej. cambio de reglas) con actor y detalle. Acepta un
   * EntityManager para quedar en la MISMA transacción que el cambio auditado.
   */
  async registrar(
    ev: {
      accion: string;
      tabla: string;
      condominioId: number;
      registroId?: number | null;
      usuarioId?: number | null;
      detalle?: Record<string, unknown>;
    },
    manager?: EntityManager,
  ) {
    const repo = manager ? manager.getRepository(Auditoria) : this.repo;
    return repo.save(
      repo.create({
        accion: ev.accion,
        tabla_afectada: ev.tabla,
        condominio_id: ev.condominioId,
        registro_id: ev.registroId ?? null,
        id_usuario: ev.usuarioId ?? undefined,
        detalle: ev.detalle ?? null,
      }),
    );
  }

  // Listar los registros de auditoría del condominio, opcionalmente por tabla o rango de fechas
  async findAll(
    condominioId: number,
    filtros?: { tabla?: string; desde?: string; hasta?: string },
  ) {
    const where: any = { condominio_id: condominioId };

    if (filtros?.tabla) {
      where.tabla_afectada = Like(`%${filtros.tabla}%`);
    }

    if (filtros?.desde && filtros?.hasta) {
      where.fecha = Between(
        fechaValida(filtros.desde, 'desde'),
        fechaValida(filtros.hasta, 'hasta'),
      );
    }

    return this.repo.find({
      where,
      relations: ['usuario'],
      order: { fecha: 'DESC' },
    });
  }

  // Buscar registro específico dentro del condominio
  async findOne(id: number, condominioId: number) {
    const registro = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['usuario'],
    });
    if (!registro)
      throw new NotFoundException('Registro de auditoría no encontrado');
    return registro;
  }

  // Borrar registros antiguos DEL CONDOMINIO (mantenimiento). Nunca toca otros condominios ni plataforma.
  async clearOld(fecha_limite: string, condominioId: number) {
    const limite = fechaValida(fecha_limite, 'fecha');
    const result = await this.repo
      .createQueryBuilder()
      .delete()
      .where('fecha < :fecha AND condominio_id = :cid', {
        fecha: limite,
        cid: condominioId,
      })
      .execute();

    return { message: `Registros eliminados: ${result.affected}` };
  }
}
