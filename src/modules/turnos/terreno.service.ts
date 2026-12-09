import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PorteriaDto, UbicacionDto } from './dto/terreno.dto';
import { guardiasOcupados } from './ocupacion';

/** Un recorrido en vivo deja de mostrarse si no se actualiza en este tiempo. */
const VIGENCIA_SEGUIMIENTO = '3 minutes';

@Injectable()
export class TerrenoService {
  constructor(private readonly db: DataSource) {}

  // ───────── Porterías ─────────

  /** Porterías del condominio con los guardias que tienen asignados (asignación opcional). */
  listarPorterias(cid: number) {
    return this.db.query(
      `SELECT p.id, p.nombre, p.activa,
              COALESCE((SELECT json_agg(json_build_object('id', g.id, 'nombre', g.nombre) ORDER BY g.nombre)
                          FROM guardias g
                         WHERE g.id_porteria = p.id AND g.condominio_id = p.condominio_id), '[]') AS guardias
         FROM porterias p
        WHERE p.condominio_id = $1
        ORDER BY p.nombre`,
      [cid],
    );
  }

  private async validarGuardias(cid: number, ids: number[]) {
    if (!ids.length) return;
    const filas = await this.db.query(
      `SELECT id FROM guardias WHERE condominio_id = $1 AND id = ANY($2::int[])`,
      [cid, ids],
    );
    if (filas.length !== ids.length) {
      throw new BadRequestException(
        'Alguno de los guardias elegidos no existe en este condominio.',
      );
    }
  }

  /** Deja asignados a la portería exactamente estos guardias (un guardia pertenece a una sola). */
  private async asignarGuardias(
    cid: number,
    idPorteria: number,
    ids: number[],
  ) {
    await this.db.query(
      `UPDATE guardias SET id_porteria = NULL
        WHERE condominio_id = $1 AND id_porteria = $2 AND NOT (id = ANY($3::int[]))`,
      [cid, idPorteria, ids],
    );
    if (ids.length) {
      await this.db.query(
        `UPDATE guardias SET id_porteria = $2 WHERE condominio_id = $1 AND id = ANY($3::int[])`,
        [cid, idPorteria, ids],
      );
    }
  }

  async guardarPorteria(cid: number, dto: PorteriaDto, id?: number) {
    const nombre = dto.nombre.trim();
    if (!nombre)
      throw new BadRequestException('Escribe el nombre de la portería.');
    const ids = dto.ids_guardias ? [...new Set(dto.ids_guardias)] : null;
    try {
      if (ids) await this.validarGuardias(cid, ids);
      if (!id) {
        const [p] = await this.db.query(
          `INSERT INTO porterias (condominio_id, nombre, activa) VALUES ($1, $2, $3)
           RETURNING id, nombre, activa`,
          [cid, nombre, dto.activa ?? true],
        );
        if (ids) await this.asignarGuardias(cid, p.id, ids);
        return p;
      }
      const filas = await this.db.query(
        `SELECT id FROM porterias WHERE id = $1 AND condominio_id = $2`,
        [id, cid],
      );
      if (!filas.length) throw new NotFoundException('Portería no encontrada.');
      await this.db.query(
        `UPDATE porterias SET nombre = $2, activa = COALESCE($3, activa) WHERE id = $1`,
        [id, nombre, dto.activa ?? null],
      );
      if (ids) await this.asignarGuardias(cid, id, ids);
      return { id, nombre, activa: dto.activa };
    } catch (e: any) {
      if (e?.code === '23505' || e?.driverError?.code === '23505') {
        throw new ConflictException('Ya existe una portería con ese nombre.');
      }
      throw e;
    }
  }

  /**
   * Portería del guardia autenticado: la del turno en el que está ahora o, si no tiene turno,
   * la que el administrador le asignó (opcional). Sin ninguna, devuelve null.
   */
  async miPorteria(idGuardia: number | null, cid: number) {
    if (!idGuardia) return { porteria: null, origen: null };
    const turno = await this.db.query(
      `SELECT p.id, p.nombre
         FROM turnos t JOIN porterias p ON p.id = t.id_porteria
        WHERE t.condominio_id = $2 AND t.observacion_termino IS NULL
          AND (t.id_guardia = $1 OR (
                EXISTS (SELECT 1 FROM turnos_guardias_apoyo a WHERE a.id_turno = t.id AND a.id_guardia = $1)
                AND COALESCE((SELECT e.tipo <> 'salida' FROM turnos_guardias_eventos e
                               WHERE e.id_turno = t.id AND e.id_guardia = $1 AND e.tipo IN ('llegada','salida')
                               ORDER BY e.fecha_hora_evento DESC, e.id DESC LIMIT 1), TRUE)))
        ORDER BY (t.id_guardia = $1) DESC, t.id DESC LIMIT 1`,
      [idGuardia, cid],
    );
    if (turno.length) return { porteria: turno[0], origen: 'turno' };
    const asignada = await this.db.query(
      `SELECT p.id, p.nombre
         FROM guardias g JOIN porterias p ON p.id = g.id_porteria
        WHERE g.id = $1 AND g.condominio_id = $2 AND p.activa`,
      [idGuardia, cid],
    );
    return asignada.length
      ? { porteria: asignada[0], origen: 'asignada' }
      : { porteria: null, origen: null };
  }

  /**
   * Resumen de los últimos 30 días por portería (solo tiene sentido con más de una).
   * Los registros anteriores a la función, o hechos sin portería, se cuentan aparte.
   */
  async analisis(cid: number) {
    const porterias: { id: number; nombre: string; activa: boolean }[] =
      await this.db.query(
        `SELECT id, nombre, activa FROM porterias WHERE condominio_id = $1 ORDER BY nombre`,
        [cid],
      );
    const ingresos: any[] = await this.db.query(
      `SELECT r.id_porteria,
              count(*)::int AS d30,
              count(*) FILTER (WHERE r.fecha_hora_ingreso >= date_trunc('day', a.ahora))::int AS hoy,
              count(*) FILTER (WHERE r.fecha_hora_ingreso >= a.ahora - interval '7 days')::int AS d7,
              count(*) FILTER (WHERE r.tipo_visita = 'visita')::int AS visitas,
              count(*) FILTER (WHERE r.tipo_visita = 'delivery')::int AS deliveries,
              count(*) FILTER (WHERE r.tipo_visita = 'trabajador')::int AS trabajadores,
              count(*) FILTER (WHERE r.fecha_hora_salida IS NULL)::int AS dentro,
              round(avg(extract(epoch FROM (r.fecha_hora_salida - r.fecha_hora_ingreso)) / 60)
                    FILTER (WHERE r.fecha_hora_salida IS NOT NULL))::int AS permanencia_min
         FROM registros_ingreso r
        CROSS JOIN (SELECT now() AT TIME ZONE 'America/Santiago' AS ahora) a
        WHERE r.condominio_id = $1
          AND r.fecha_hora_ingreso >= a.ahora - interval '30 days'
        GROUP BY r.id_porteria`,
      [cid],
    );
    const horas: any[] = await this.db.query(
      `SELECT r.id_porteria, extract(hour FROM r.fecha_hora_ingreso)::int AS h, count(*)::int AS c
         FROM registros_ingreso r
        CROSS JOIN (SELECT now() AT TIME ZONE 'America/Santiago' AS ahora) a
        WHERE r.condominio_id = $1 AND r.id_porteria IS NOT NULL
          AND r.fecha_hora_ingreso >= a.ahora - interval '30 days'
        GROUP BY 1, 2`,
      [cid],
    );
    const turnos: any[] = await this.db.query(
      `SELECT t.id_porteria,
              count(*)::int AS turnos_30d,
              max(g.nombre) FILTER (WHERE t.observacion_termino IS NULL) AS en_turno
         FROM turnos t LEFT JOIN guardias g ON g.id = t.id_guardia
        WHERE t.condominio_id = $1 AND t.id_porteria IS NOT NULL
          AND (t.observacion_termino IS NULL OR t.fecha_hora_inicio >= now() - interval '30 days')
        GROUP BY t.id_porteria`,
      [cid],
    );
    const asignados: any[] = await this.db.query(
      `SELECT id_porteria, count(*)::int AS n FROM guardias
        WHERE condominio_id = $1 AND id_porteria IS NOT NULL AND activo GROUP BY id_porteria`,
      [cid],
    );

    const totalConPorteria = ingresos
      .filter((i) => i.id_porteria !== null)
      .reduce((a, i) => a + i.d30, 0);
    const sinPorteria = ingresos.find((i) => i.id_porteria === null)?.d30 ?? 0;

    return {
      periodo_dias: 30,
      sin_porteria_30d: sinPorteria,
      porterias: porterias.map((p) => {
        const i = ingresos.find((x) => x.id_porteria === p.id);
        const t = turnos.find((x) => x.id_porteria === p.id);
        const porHora = Array.from(
          { length: 24 },
          (_, h) =>
            horas.find((x) => x.id_porteria === p.id && x.h === h)?.c ?? 0,
        );
        const max = Math.max(...porHora);
        return {
          id: p.id,
          nombre: p.nombre,
          activa: p.activa,
          guardias_asignados:
            asignados.find((x) => x.id_porteria === p.id)?.n ?? 0,
          en_turno: t?.en_turno ?? null,
          turnos_30d: t?.turnos_30d ?? 0,
          ingresos_hoy: i?.hoy ?? 0,
          ingresos_7d: i?.d7 ?? 0,
          ingresos_30d: i?.d30 ?? 0,
          visitas: i?.visitas ?? 0,
          deliveries: i?.deliveries ?? 0,
          trabajadores: i?.trabajadores ?? 0,
          dentro_ahora: i?.dentro ?? 0,
          permanencia_min: i?.permanencia_min ?? null,
          hora_punta: max > 0 ? porHora.indexOf(max) : null,
          por_hora: porHora,
          porcentaje: totalConPorteria
            ? Math.round(((i?.d30 ?? 0) / totalConPorteria) * 100)
            : 0,
        };
      }),
    };
  }

  // ───────── Quién está de turno ─────────

  /** Guardias que no se pueden sumar a otro turno (para marcarlos en los formularios). */
  ocupados(cid: number) {
    return guardiasOcupados(this.db, cid);
  }

  /** El guardia debe formar parte (y seguir presente) en algún turno en curso. */
  private async miTurno(
    idGuardia: number | null,
    cid: number,
  ): Promise<number> {
    const filas = idGuardia
      ? await this.db.query(
          `SELECT t.id FROM turnos t
            WHERE t.condominio_id = $2 AND t.observacion_termino IS NULL
              AND (t.id_guardia = $1 OR (
                    EXISTS (SELECT 1 FROM turnos_guardias_apoyo a WHERE a.id_turno = t.id AND a.id_guardia = $1)
                    AND COALESCE((SELECT e.tipo <> 'salida' FROM turnos_guardias_eventos e
                                   WHERE e.id_turno = t.id AND e.id_guardia = $1 AND e.tipo IN ('llegada','salida')
                                   ORDER BY e.fecha_hora_evento DESC, e.id DESC LIMIT 1), TRUE)))
            ORDER BY (t.id_guardia = $1) DESC, t.id DESC LIMIT 1`,
          [idGuardia, cid],
        )
      : [];
    if (!filas.length) {
      throw new ForbiddenException('Debes estar en un turno en curso.');
    }
    return filas[0].id;
  }

  async enTurno(idGuardia: number | null, cid: number) {
    await this.miTurno(idGuardia, cid);
    return this.db.query(
      `SELECT t.id AS id_turno, p.nombre AS porteria,
              json_build_object('id', g.id, 'nombre', g.nombre, 'telefono', g.telefono) AS encargado,
              COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre, 'telefono', x.telefono) ORDER BY x.nombre)
                          FROM turnos_guardias_apoyo a JOIN guardias x ON x.id = a.id_guardia
                         WHERE a.id_turno = t.id
                           AND COALESCE((SELECT e.tipo <> 'salida' FROM turnos_guardias_eventos e
                                          WHERE e.id_turno = t.id AND e.id_guardia = x.id AND e.tipo IN ('llegada','salida')
                                          ORDER BY e.fecha_hora_evento DESC, e.id DESC LIMIT 1), TRUE)), '[]') AS apoyo
         FROM turnos t
         JOIN guardias g ON g.id = t.id_guardia
         LEFT JOIN porterias p ON p.id = t.id_porteria
        WHERE t.condominio_id = $1 AND t.observacion_termino IS NULL
        ORDER BY p.nombre NULLS LAST, g.nombre`,
      [cid],
    );
  }

  // ───────── Ubicaciones ─────────

  async compartir(dto: UbicacionDto, idGuardia: number | null, cid: number) {
    const idTurno = await this.miTurno(idGuardia, cid);
    const ids = [...new Set(dto.ids_destinatarios)];
    if (!dto.para_todos && !ids.length) {
      throw new BadRequestException('Elige quién puede ver tu ubicación.');
    }
    if (ids.length) {
      const enTurno = new Set(
        (await guardiasOcupados(this.db, cid, ids)).map((o) => o.id_guardia),
      );
      if (ids.some((i) => !enTurno.has(i))) {
        throw new BadRequestException(
          'Solo puedes elegir guardias que estén en un turno en curso.',
        );
      }
    }
    // No se guarda historial de recorridos: solo el último punto en vivo, y nada de más de un día.
    await this.db.query(
      `DELETE FROM ubicaciones_guardia
        WHERE condominio_id = $1
          AND (fecha_hora < now() - interval '24 hours' OR (id_guardia = $2 AND origen = $3))`,
      [cid, idGuardia, dto.origen],
    );
    await this.db.query(
      `INSERT INTO ubicaciones_guardia
         (condominio_id, id_guardia, id_turno, latitud, longitud, precision_m, origen, para_todos, destinatarios)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::int[])`,
      [
        cid,
        idGuardia,
        idTurno,
        dto.latitud,
        dto.longitud,
        dto.precision_m ?? null,
        dto.origen,
        dto.para_todos,
        ids,
      ],
    );
    return { ok: true };
  }

  async detenerSeguimiento(idGuardia: number | null, cid: number) {
    await this.db.query(
      `DELETE FROM ubicaciones_guardia WHERE condominio_id = $1 AND id_guardia = $2 AND origen = 'seguimiento'`,
      [cid, idGuardia],
    );
    return { ok: true };
  }

  /** Lo que otros compartieron conmigo y sigue vigente. */
  async visibles(idGuardia: number | null, cid: number) {
    await this.miTurno(idGuardia, cid);
    return this.db.query(
      `SELECT u.id, u.id_guardia, g.nombre, u.latitud, u.longitud, u.precision_m, u.origen, u.fecha_hora
         FROM ubicaciones_guardia u
         JOIN guardias g ON g.id = u.id_guardia
         JOIN turnos t ON t.id = u.id_turno AND t.observacion_termino IS NULL
        WHERE u.condominio_id = $1 AND u.id_guardia <> $2
          AND (u.para_todos OR $2 = ANY(u.destinatarios))
          AND (u.origen = 'envio' OR u.fecha_hora > now() - interval '${VIGENCIA_SEGUIMIENTO}')
        ORDER BY u.fecha_hora DESC`,
      [cid, idGuardia],
    );
  }
}
