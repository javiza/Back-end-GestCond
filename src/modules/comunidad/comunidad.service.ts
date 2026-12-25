import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  CrearComunidadItemDto,
  CambiarEstadoComunidadDto,
} from './dto/comunidad.dto';

export const TIPOS_COMUNIDAD = [
  'ENCOMIENDA',
  'INCIDENTE',
  'RESERVA',
  'MANTENCION',
  'EMERGENCIA',
] as const;
export type TipoComunidad = (typeof TIPOS_COMUNIDAD)[number];

const ESTADOS = [
  'NUEVO',
  'PENDIENTE',
  'EN_PROCESO',
  'RESUELTO',
  'ENTREGADO',
  'CANCELADO',
  'RECHAZADO',
] as const;

export interface ComunidadActor {
  id: number;
  rol: string;
  condominio_id?: number | null;
}

@Injectable()
export class ComunidadService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private tenant(actor: ComunidadActor): number {
    const id = Number(actor.condominio_id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new ForbiddenException('La cuenta no tiene un condominio activo.');
    }
    return id;
  }

  private esAdmin(actor: ComunidadActor): boolean {
    return actor.rol === 'administrador' || actor.rol === 'super_admin';
  }

  private esOperador(actor: ComunidadActor): boolean {
    return this.esAdmin(actor) || actor.rol === 'guardia';
  }

  async crear(
    actor: ComunidadActor,
    tipo: TipoComunidad,
    dto: CrearComunidadItemDto,
  ) {
    const condominioId = this.tenant(actor);
    if (tipo === 'EMERGENCIA' && !this.esOperador(actor)) {
      throw new ForbiddenException(
        'Solo administración o guardias pueden emitir emergencias.',
      );
    }
    if (tipo === 'ENCOMIENDA' && !this.esOperador(actor)) {
      throw new ForbiddenException(
        'Solo portería o administración pueden registrar encomiendas.',
      );
    }

    let inicio: Date | null = null;
    let fin: Date | null = null;
    if (tipo === 'RESERVA') {
      if (!dto.fecha_inicio || !dto.fecha_fin || !dto.recurso?.trim()) {
        throw new BadRequestException(
          'Una reserva requiere recurso, fecha_inicio y fecha_fin.',
        );
      }
      inicio = new Date(dto.fecha_inicio);
      fin = new Date(dto.fecha_fin);
      if (!(inicio < fin) || inicio.getTime() <= Date.now()) {
        throw new BadRequestException(
          'El horario de reserva no es válido o ya pasó.',
        );
      }
    }

    // La reserva y su notificación se escriben en una transacción. El advisory lock por
    // condominio/recurso evita que dos solicitudes simultáneas reserven el mismo horario.
    return this.ds.transaction(async (em) => {
      if (tipo === 'RESERVA') {
        await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `sentri-reserva:${condominioId}:${dto.recurso!.trim().toLowerCase()}`,
        ]);
        const conflictos = await em.query(
          `SELECT id FROM comunidad_items
            WHERE condominio_id = $1 AND tipo = 'RESERVA' AND LOWER(recurso) = LOWER($2)
              AND estado NOT IN ('CANCELADO','RECHAZADO')
              AND fecha_inicio < $4::timestamptz AND fecha_fin > $3::timestamptz
            LIMIT 1`,
          [condominioId, dto.recurso!.trim(), dto.fecha_inicio, dto.fecha_fin],
        );
        if (conflictos.length)
          throw new BadRequestException(
            'Ese espacio ya está reservado en el horario solicitado.',
          );
      }

      let destino: number | null = null;
      if (tipo === 'ENCOMIENDA' && dto.usuario_destino_id) {
        const miembro = await em.query(
          `SELECT 1 FROM usuario_condominio uc JOIN usuarios u ON u.id = uc.usuario_id
            WHERE uc.usuario_id = $1 AND uc.condominio_id = $2 AND uc.activo = TRUE AND u.activo = TRUE LIMIT 1`,
          [dto.usuario_destino_id, condominioId],
        );
        if (!miembro.length)
          throw new BadRequestException(
            'El destinatario no pertenece a este condominio.',
          );
        destino = dto.usuario_destino_id;
      } else if (tipo === 'ENCOMIENDA' && dto.unidad?.trim()) {
        // Resuelve al responsable con sesión habilitada a partir de la dirección de la casa.
        const residentes = await em.query(
          `SELECT r.id_usuario
             FROM residentes r JOIN casas c ON c.id = r.id_casa AND c.condominio_id = r.condominio_id
            WHERE r.condominio_id = $1 AND LOWER(TRIM(c.direccion)) = LOWER(TRIM($2))
              AND r.activo = TRUE AND r.id_usuario IS NOT NULL
            ORDER BY r.es_dueno DESC, r.id ASC LIMIT 1`,
          [condominioId, dto.unidad.trim()],
        );
        destino = residentes[0]?.id_usuario ?? null;
      }

      const filas = await em.query(
        `INSERT INTO comunidad_items
          (condominio_id, tipo, estado, titulo, detalle, unidad, recurso, fecha_inicio, fecha_fin, creado_por, usuario_destino_id, datos)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
         RETURNING id, condominio_id, tipo, estado, titulo, detalle, unidad, recurso, fecha_inicio, fecha_fin, creado_por, usuario_destino_id, datos, creado_en`,
        [
          condominioId,
          tipo,
          tipo === 'RESERVA' ? 'PENDIENTE' : 'NUEVO',
          dto.titulo.trim(),
          dto.detalle ?? null,
          dto.unidad ?? null,
          dto.recurso ?? null,
          dto.fecha_inicio ?? null,
          dto.fecha_fin ?? null,
          actor.id,
          destino,
          JSON.stringify(dto.datos ?? {}),
        ],
      );
      const item = filas[0];

      if (tipo === 'ENCOMIENDA' && destino) {
        await em.query(
          `INSERT INTO notificaciones (condominio_id, usuario_destino_id, titulo, mensaje, tipo, referencia_tipo, referencia_id)
           VALUES ($1,$2,'Encomienda recibida',$3,'ENCOMIENDA','comunidad',$4)`,
          [condominioId, destino, `Portería registró: ${item.titulo}`, item.id],
        );
      }
      if (tipo === 'EMERGENCIA') {
        await em.query(
          `INSERT INTO notificaciones (condominio_id, usuario_destino_id, titulo, mensaje, tipo, referencia_tipo, referencia_id)
           SELECT $1, uc.usuario_id, $2, $3, 'EMERGENCIA', 'comunidad', $4
             FROM usuario_condominio uc JOIN usuarios u ON u.id = uc.usuario_id
            WHERE uc.condominio_id = $1 AND uc.activo = TRUE AND u.activo = TRUE`,
          [
            condominioId,
            item.titulo,
            item.detalle ?? 'Se ha emitido una alerta de emergencia.',
            item.id,
          ],
        );
      }
      return item;
    });
  }

  async listar(actor: ComunidadActor, tipo: TipoComunidad, limite = 100) {
    const condominioId = this.tenant(actor);
    const n = Math.min(Math.max(Number(limite) || 100, 1), 200);
    if (this.esOperador(actor)) {
      return this.ds.query(
        `SELECT * FROM comunidad_items WHERE condominio_id = $1 AND tipo = $2 ORDER BY creado_en DESC LIMIT $3`,
        [condominioId, tipo, n],
      );
    }
    return this.ds.query(
      `SELECT * FROM comunidad_items WHERE condominio_id = $1 AND tipo = $2
        AND (creado_por = $3 OR usuario_destino_id = $3) ORDER BY creado_en DESC LIMIT $4`,
      [condominioId, tipo, actor.id, n],
    );
  }

  async cambiarEstado(
    actor: ComunidadActor,
    id: number,
    dto: CambiarEstadoComunidadDto,
  ) {
    const condominioId = this.tenant(actor);
    const estado = dto.estado.trim().toUpperCase();
    if (!(ESTADOS as readonly string[]).includes(estado))
      throw new BadRequestException('Estado no válido.');
    const item = await this.ds.query(
      `SELECT id, tipo, creado_por, usuario_destino_id FROM comunidad_items WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId],
    );
    if (!item.length) throw new NotFoundException('Registro no encontrado.');
    const propio =
      Number(item[0].creado_por) === actor.id ||
      Number(item[0].usuario_destino_id) === actor.id;
    if (
      !this.esOperador(actor) &&
      !(propio && item[0].tipo === 'RESERVA' && estado === 'CANCELADO')
    ) {
      throw new ForbiddenException(
        'No tienes permiso para cambiar este registro.',
      );
    }
    const filas = await this.ds.query(
      `UPDATE comunidad_items SET estado = $3, actualizado_en = CURRENT_TIMESTAMP
        WHERE id = $1 AND condominio_id = $2 RETURNING *`,
      [id, condominioId, estado],
    );
    return filas[0];
  }

  async listarNotificaciones(actor: ComunidadActor, limite = 50) {
    const condominioId = this.tenant(actor);
    const n = Math.min(Math.max(Number(limite) || 50, 1), 100);
    return this.ds.query(
      `SELECT id, titulo, mensaje, tipo, referencia_tipo, referencia_id, leida_en, creado_en
         FROM notificaciones WHERE condominio_id = $1 AND usuario_destino_id = $2
        ORDER BY creado_en DESC LIMIT $3`,
      [condominioId, actor.id, n],
    );
  }

  async marcarNotificacionLeida(actor: ComunidadActor, id: number) {
    const condominioId = this.tenant(actor);
    const rows = await this.ds.query(
      `UPDATE notificaciones SET leida_en = COALESCE(leida_en, CURRENT_TIMESTAMP)
        WHERE id = $1 AND condominio_id = $2 AND usuario_destino_id = $3 RETURNING id, leida_en`,
      [id, condominioId, actor.id],
    );
    if (!rows.length)
      throw new NotFoundException('Notificación no encontrada.');
    return rows[0];
  }

  private async notificar(
    condominioId: number,
    usuarioId: number,
    titulo: string,
    mensaje: string,
    tipo: string,
    referenciaId: number,
  ) {
    await this.ds.query(
      `INSERT INTO notificaciones (condominio_id, usuario_destino_id, titulo, mensaje, tipo, referencia_tipo, referencia_id)
       VALUES ($1,$2,$3,$4,$5,'comunidad',$6)`,
      [condominioId, usuarioId, titulo, mensaje, tipo, referenciaId],
    );
  }
}
