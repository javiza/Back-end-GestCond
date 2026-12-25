import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Operaciones globales de Registeria. Cada método es exclusivo de super_admin.
 * No se exponen RUT ni correos personales en el listado general.
 */
@Injectable()
export class PlataformaService {
  private readonly logger = new Logger(PlataformaService.name);

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async dashboard() {
    const [resumen] = await this.ds.query(`
      SELECT
        COUNT(*)::int AS condominios_total,
        COUNT(*) FILTER (WHERE estado = 'ACTIVO')::int AS condominios_activos,
        COUNT(*) FILTER (WHERE estado = 'SUSPENDIDO')::int AS condominios_suspendidos,
        COUNT(*) FILTER (WHERE estado = 'INACTIVO')::int AS condominios_inactivos
      FROM condominios
    `);
    const [suscripciones] = await this.ds.query(`
      SELECT
        COUNT(*) FILTER (WHERE estado = 'TRIAL')::int AS pruebas,
        COUNT(*) FILTER (WHERE estado = 'ACTIVE')::int AS activas,
        COUNT(*) FILTER (WHERE estado = 'PAST_DUE')::int AS morosas,
        COUNT(*) FILTER (WHERE estado = 'SUSPENDED')::int AS suspendidas
      FROM suscripciones
    `);
    const condominios = await this.listarCondominios();
    const planes = await this.listarPlanes();
    return { resumen, suscripciones, condominios, planes };
  }

  async listarCondominios() {
    return this.ds.query(`
      SELECT c.id, c.nombre, c.slug, c.estado, c.fecha_creacion,
             c.contacto_email,
             s.id AS suscripcion_id, s.estado AS suscripcion_estado,
             p.id AS plan_id, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
             p.precio_mensual,
             COUNT(DISTINCT uc.usuario_id) FILTER (WHERE uc.activo = TRUE)::int AS usuarios
        FROM condominios c
        LEFT JOIN LATERAL (
          SELECT ss.* FROM suscripciones ss
           WHERE ss.condominio_id = c.id
           ORDER BY (ss.estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')) DESC, ss.id DESC
           LIMIT 1
        ) s ON TRUE
        LEFT JOIN planes p ON p.id = s.plan_id
        LEFT JOIN usuario_condominio uc ON uc.condominio_id = c.id
       GROUP BY c.id, s.id, p.id
       ORDER BY c.fecha_creacion DESC, c.id DESC
       LIMIT 500
    `);
  }

  async listarPlanes() {
    return this.ds.query(`
      SELECT id, codigo, nombre, descripcion, precio_mensual, moneda, activo, limites
        FROM planes ORDER BY id
    `);
  }

  async cambiarEstadoCondominio(
    id: number,
    estado: 'ACTIVO' | 'SUSPENDIDO' | 'INACTIVO',
    actorId: number,
  ) {
    const [actual] = await this.ds.query(
      `SELECT id, estado FROM condominios WHERE id = $1`,
      [id],
    );
    if (!actual) throw new NotFoundException('Condominio no encontrado.');
    await this.ds.transaction(async (em) => {
      await em.query(
        `UPDATE condominios SET estado = $2, fecha_actualizacion = NOW() WHERE id = $1`,
        [id, estado],
      );
      await em.query(
        `INSERT INTO auditoria (accion, tabla_afectada, condominio_id, registro_id, detalle, id_usuario)
         VALUES ('UPDATE', 'condominios', NULL, $1, $2::jsonb, $3)`,
        [
          id,
          JSON.stringify({
            estado_anterior: actual.estado,
            estado_nuevo: estado,
            origen: 'panel_plataforma',
          }),
          actorId,
        ],
      );
    });
    this.logger.warn(
      `Super admin #${actorId} cambió estado del condominio #${id}: ${actual.estado} -> ${estado}`,
    );
    return { ok: true, id, estado };
  }

  async actualizarSuscripcion(
    condominioId: number,
    cambios: { estado?: string; plan_id?: number },
    actorId: number,
  ) {
    if (!cambios.estado && !cambios.plan_id) {
      throw new BadRequestException('Debes indicar un estado o un plan.');
    }
    return this.ds.transaction(async (em) => {
      const [s] = await em.query(
        `SELECT id, estado, plan_id FROM suscripciones
          WHERE condominio_id = $1
          ORDER BY (estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')) DESC, id DESC
          LIMIT 1 FOR UPDATE`,
        [condominioId],
      );
      if (!s)
        throw new NotFoundException('El condominio no tiene suscripción.');
      if (cambios.plan_id) {
        const [plan] = await em.query(`SELECT id FROM planes WHERE id = $1`, [
          cambios.plan_id,
        ]);
        if (!plan) throw new NotFoundException('Plan no encontrado.');
      }
      const nuevoEstado = cambios.estado ?? s.estado;
      await em.query(
        `UPDATE suscripciones
            SET estado = $2,
                plan_id = COALESCE($3, plan_id),
                cancelar_al_fin_periodo = CASE WHEN $2 = 'ACTIVE' THEN FALSE ELSE cancelar_al_fin_periodo END,
                fecha_actualizacion = NOW()
          WHERE id = $1`,
        [s.id, nuevoEstado, cambios.plan_id ?? null],
      );
      if (nuevoEstado !== s.estado) {
        await em.query(
          `INSERT INTO suscripcion_eventos
             (suscripcion_id, condominio_id, estado_anterior, estado_nuevo, motivo, actor_usuario_id)
           VALUES ($1,$2,$3,$4,'Cambio desde panel de plataforma',$5)`,
          [s.id, condominioId, s.estado, nuevoEstado, actorId],
        );
      }
      await em.query(
        `INSERT INTO auditoria (accion, tabla_afectada, condominio_id, registro_id, detalle, id_usuario)
         VALUES ('UPDATE', 'suscripciones', NULL, $1, $2::jsonb, $3)`,
        [
          s.id,
          JSON.stringify({
            condominio_id: condominioId,
            estado_anterior: s.estado,
            estado_nuevo: nuevoEstado,
            plan_id_anterior: s.plan_id,
            plan_id_nuevo: cambios.plan_id ?? s.plan_id,
            origen: 'panel_plataforma',
          }),
          actorId,
        ],
      );
      return {
        ok: true,
        condominio_id: condominioId,
        estado: nuevoEstado,
        plan_id: cambios.plan_id ?? s.plan_id,
      };
    });
  }

  async actualizarPlan(
    id: number,
    cambios: { nombre?: string; precio_mensual?: number; activo?: boolean },
    actorId: number,
  ) {
    if (!Object.keys(cambios).length)
      throw new BadRequestException('No hay cambios para guardar.');
    const [actual] = await this.ds.query(
      `SELECT id, nombre, precio_mensual, activo FROM planes WHERE id = $1`,
      [id],
    );
    if (!actual) throw new NotFoundException('Plan no encontrado.');
    await this.ds.query(
      `UPDATE planes
          SET nombre = COALESCE($2, nombre),
              precio_mensual = COALESCE($3, precio_mensual),
              activo = COALESCE($4, activo)
        WHERE id = $1`,
      [
        id,
        cambios.nombre ?? null,
        cambios.precio_mensual ?? null,
        cambios.activo ?? null,
      ],
    );
    await this.ds.query(
      `INSERT INTO auditoria (accion, tabla_afectada, condominio_id, registro_id, detalle, id_usuario)
       VALUES ('UPDATE', 'planes', NULL, $1, $2::jsonb, $3)`,
      [
        id,
        JSON.stringify({
          nombre_anterior: actual.nombre,
          precio_anterior: actual.precio_mensual,
          activo_anterior: actual.activo,
          cambios,
          origen: 'panel_plataforma',
        }),
        actorId,
      ],
    );
    this.logger.warn(`Super admin #${actorId} actualizó plan #${id}`);
    return { ok: true, id };
  }
}
