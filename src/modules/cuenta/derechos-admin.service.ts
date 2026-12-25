import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  GestionarSolicitudDto,
  OrigenSolicitud,
  RegistrarSolicitudTitularDto,
} from './dto/derechos-admin.dto';

const RUT_NORM = (col: string) => `UPPER(REPLACE(${col}, '.', ''))`;

/**
 * Gestión, por la administración del condominio (responsable de los datos), de las solicitudes de
 * derechos de los titulares: de usuarios con cuenta (`solicitudes_derechos`) y de personas sin cuenta
 * como visitas o proveedores (`solicitudes_titular`, registradas por la administración).
 * Todo queda acotado al condominio del token.
 */
@Injectable()
export class DerechosAdminService {
  private readonly logger = new Logger(DerechosAdminService.name);

  constructor(private readonly ds: DataSource) {}

  listar(cid: number, estado?: string) {
    return this.ds
      .query(
        `SELECT * FROM (
         SELECT 'usuario' AS origen, s.id, s.tipo, s.estado, u.nombre AS titular_nombre, u.rut AS titular_rut,
                s.detalle, s.respuesta, s.creada_en, s.vence_en, s.resuelta_en, s.prorrogada_en
           FROM solicitudes_derechos s JOIN usuarios u ON u.id = s.usuario_id
          WHERE s.condominio_id = $1
         UNION ALL
         SELECT 'titular', t.id, lower(t.tipo),
                CASE t.estado WHEN 'RECIBIDA' THEN 'pendiente' ELSE lower(t.estado) END,
                t.titular_nombre, t.titular_rut, t.detalle, t.resolucion,
                t.fecha_recepcion, t.fecha_limite, t.fecha_resolucion, t.prorrogada_en
           FROM solicitudes_titular t WHERE t.condominio_id = $1
       ) x
       WHERE ($2::text IS NULL OR x.estado = $2)
       ORDER BY (x.estado IN ('pendiente','en_proceso')) DESC, x.vence_en ASC
       LIMIT 300`,
        [cid, estado ?? null],
      )
      .then((filas: any[]) =>
        filas.map((f) => ({
          ...f,
          vencida:
            ['pendiente', 'en_proceso'].includes(f.estado) &&
            new Date(f.vence_en) < new Date(),
        })),
      );
  }

  async registrarTitular(
    cid: number,
    adminId: number,
    dto: RegistrarSolicitudTitularDto,
  ) {
    const [fila] = await this.ds.query(
      `INSERT INTO solicitudes_titular
         (condominio_id, tipo, titular_rut, titular_nombre, titular_email, detalle, fecha_limite, atendida_por)
       VALUES ($1, upper($2), $3, $4, $5, $6, now() + interval '30 days', $7)
       RETURNING id, tipo, estado, fecha_recepcion, fecha_limite`,
      [
        cid,
        dto.tipo,
        dto.titular_rut,
        dto.titular_nombre ?? null,
        dto.titular_email ?? null,
        dto.detalle ?? null,
        adminId,
      ],
    );
    return fila;
  }

  async gestionar(
    origen: OrigenSolicitud,
    id: number,
    cid: number,
    adminId: number,
    dto: GestionarSolicitudDto,
  ) {
    if (!dto.estado && !dto.prorrogar)
      throw new BadRequestException('Indica un estado o la prórroga.');
    if ((dto.estado === 'rechazada' || dto.prorrogar) && !dto.respuesta) {
      throw new BadRequestException(
        'Rechazar o prorrogar exige explicar el motivo en la respuesta.',
      );
    }
    const s = await this.obtener(origen, id, cid);
    if (['resuelta', 'rechazada'].includes(s.estado))
      throw new ConflictException('La solicitud ya fue cerrada.');
    if (dto.prorrogar && s.prorrogada_en)
      throw new ConflictException('El plazo ya fue prorrogado una vez.');

    const cierra = dto.estado === 'resuelta' || dto.estado === 'rechazada';
    if (origen === 'usuario') {
      await this.ds.query(
        `UPDATE solicitudes_derechos
            SET estado = COALESCE($3, estado), respuesta = COALESCE($4, respuesta), atendida_por = $5,
                resuelta_en = CASE WHEN $6 THEN now() ELSE resuelta_en END,
                vence_en = CASE WHEN $7 THEN vence_en + interval '30 days' ELSE vence_en END,
                prorrogada_en = CASE WHEN $7 THEN now() ELSE prorrogada_en END
          WHERE id = $1 AND condominio_id = $2`,
        [
          id,
          cid,
          dto.estado ?? null,
          dto.respuesta ?? null,
          adminId,
          cierra,
          !!dto.prorrogar,
        ],
      );
    } else {
      await this.ds.query(
        `UPDATE solicitudes_titular
            SET estado = COALESCE(upper($3), estado), resolucion = COALESCE($4, resolucion), atendida_por = $5,
                fecha_resolucion = CASE WHEN $6 THEN now() ELSE fecha_resolucion END,
                fecha_limite = CASE WHEN $7 THEN fecha_limite + interval '30 days' ELSE fecha_limite END,
                prorrogada_en = CASE WHEN $7 THEN now() ELSE prorrogada_en END
          WHERE id = $1 AND condominio_id = $2`,
        [
          id,
          cid,
          dto.estado ?? null,
          dto.respuesta ?? null,
          adminId,
          cierra,
          !!dto.prorrogar,
        ],
      );
    }
    return { ok: true };
  }

  /**
   * Ejecuta una supresión: anonimiza los datos identificables de la persona en ESTE condominio.
   * La administración decide antes si procede (la ley admite excepciones, p. ej. obligación legal
   * de conservar o defensa en reclamaciones): si no procede, debe rechazarla con fundamento.
   */
  async ejecutarSupresion(
    origen: OrigenSolicitud,
    id: number,
    cid: number,
    adminId: number,
  ) {
    const s = await this.obtener(origen, id, cid);
    if (String(s.tipo).toLowerCase() !== 'supresion')
      throw new BadRequestException('La solicitud no es de supresión.');
    if (['resuelta', 'rechazada'].includes(s.estado))
      throw new ConflictException('La solicitud ya fue cerrada.');

    const resumen = await this.ds.transaction(async (m) => {
      const r: Record<string, number | string> = {};
      const rut: string = s.titular_rut;
      const norm = rut.replace(/\./g, '').toUpperCase();

      if (origen === 'usuario')
        await this.anonimizarCuenta(m, s.usuario_id, cid, r);

      const cuenta = async (clave: string, sql: string, params: unknown[]) => {
        const res = await m.query(sql, params);
        r[clave] = res?.[1] ?? 0;
      };
      await cuenta(
        'registros_de_ingreso',
        `UPDATE registros_ingreso SET nombre = NULL, rut = NULL, patente = NULL
          WHERE condominio_id = $1 AND ${RUT_NORM('rut')} = $2`,
        [cid, norm],
      );
      await cuenta(
        'autorizaciones_qr',
        `UPDATE autorizacion_qr SET nombre_visita = 'Visita eliminada', rut = NULL, patente = NULL
          WHERE condominio_id = $1 AND ${RUT_NORM('rut')} = $2`,
        [cid, norm],
      );
      await cuenta(
        'solicitudes_de_acceso',
        `UPDATE solicitudes_acceso SET nombre_visita = NULL, rut = NULL, patente = NULL
          WHERE condominio_id = $1 AND ${RUT_NORM('rut')} = $2`,
        [cid, norm],
      );
      return r;
    });

    const respuesta =
      'Supresión ejecutada: se anonimizaron tus datos identificables en este condominio.';
    await this.gestionar(origen, id, cid, adminId, {
      estado: 'resuelta',
      respuesta,
    });
    this.logger.warn(
      `Supresión ejecutada (${origen} #${id}, condominio #${cid}) por usuario #${adminId}`,
    );
    return { ok: true, anonimizado: resumen };
  }

  private async anonimizarCuenta(
    m: EntityManager,
    usuarioId: number,
    cid: number,
    r: Record<string, number | string>,
  ) {
    const [u] = await m.query(
      `SELECT id, rol::text AS rol FROM usuarios WHERE id = $1`,
      [usuarioId],
    );
    if (!u || u.rol === 'super_admin')
      throw new BadRequestException(
        'La cuenta no se puede anonimizar desde aquí.',
      );

    if (u.rol === 'administrador') {
      const [{ n }] = await m.query(
        `SELECT count(*)::int AS n FROM usuario_condominio uc JOIN usuarios x ON x.id = uc.usuario_id
          WHERE uc.condominio_id = $1 AND uc.activo AND x.activo AND x.rol = 'administrador' AND x.id <> $2`,
        [cid, usuarioId],
      );
      if (n === 0) {
        throw new ConflictException(
          'Es el único administrador activo del condominio: designa otro antes de suprimir su cuenta.',
        );
      }
    }

    // Fichas del condominio (el rut del titular sale de la propia ficha, no del cliente).
    for (const t of ['residentes', 'guardias'] as const) {
      const res = await m.query(
        `UPDATE ${t} SET nombre = 'Persona eliminada', rut = 'A' || id,
                email = 'eliminado-' || id || '@anonimo.invalid', telefono = NULL, activo = FALSE
          WHERE id_usuario = $1 AND condominio_id = $2`,
        [usuarioId, cid],
      );
      r[`ficha_${t}`] = res?.[1] ?? 0;
    }
    await m.query(
      `UPDATE usuario_condominio SET activo = FALSE WHERE usuario_id = $1 AND condominio_id = $2`,
      [usuarioId, cid],
    );

    const [{ otros }] = await m.query(
      `SELECT count(*)::int AS otros FROM usuario_condominio WHERE usuario_id = $1 AND activo AND condominio_id <> $2`,
      [usuarioId, cid],
    );
    if (otros > 0) {
      // La cuenta sirve a otros condominios (otros responsables): solo se la retira de este.
      r.cuenta =
        'se retiró de este condominio; se conserva porque pertenece a otros';
      return;
    }
    await m.query(
      `UPDATE usuarios SET nombre = 'Usuario eliminado', email = 'eliminado-' || id || '@anonimo.invalid',
              rut = 'A' || id, password = '!', activo = FALSE, token_version = token_version + 1
        WHERE id = $1`,
      [usuarioId],
    );
    await m.query(
      `UPDATE sesiones SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL`,
      [usuarioId],
    );
    r.cuenta = 'anonimizada';
  }

  /** Devuelve la solicitud solo si pertenece al condominio del administrador. */
  private async obtener(origen: OrigenSolicitud, id: number, cid: number) {
    const [s] =
      origen === 'usuario'
        ? await this.ds.query(
            `SELECT s.id, s.tipo, s.estado, s.prorrogada_en, s.usuario_id, u.rut AS titular_rut
               FROM solicitudes_derechos s JOIN usuarios u ON u.id = s.usuario_id
              WHERE s.id = $1 AND s.condominio_id = $2`,
            [id, cid],
          )
        : await this.ds.query(
            `SELECT id, tipo, lower(CASE estado WHEN 'RECIBIDA' THEN 'pendiente' ELSE estado END) AS estado,
                    prorrogada_en, titular_rut
               FROM solicitudes_titular WHERE id = $1 AND condominio_id = $2`,
            [id, cid],
          );
    if (!s) throw new NotFoundException('Solicitud no encontrada.');
    return s;
  }
}
