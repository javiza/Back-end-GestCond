import { ConflictException } from '@nestjs/common';
import type { Consultable } from '../../common/tenant/membresia';

export interface Ocupado {
  id_guardia: number;
  nombre: string;
  id_turno: number;
  id_responsable: number;
  responsable: string;
}

/**
 * Guardias que ya forman parte de un turno en curso: a cargo, o de apoyo/ronda sin salida
 * registrada. Con `ids` en null devuelve todos; `exceptoTurno` ignora ese turno.
 */
export async function guardiasOcupados(
  db: Consultable,
  condominioId: number,
  ids: number[] | null = null,
  exceptoTurno: number | null = null,
): Promise<Ocupado[]> {
  const filas = await db.query(
    `SELECT g.id AS id_guardia, g.nombre, t.id AS id_turno, r.id AS id_responsable, r.nombre AS responsable
       FROM turnos t
       JOIN guardias r ON r.id = t.id_guardia
       JOIN guardias g ON g.id = t.id_guardia
            OR EXISTS (SELECT 1 FROM turnos_guardias_apoyo a WHERE a.id_turno = t.id AND a.id_guardia = g.id)
      WHERE t.condominio_id = $1 AND t.observacion_termino IS NULL
        AND ($2::int[] IS NULL OR g.id = ANY($2::int[]))
        AND ($3::int IS NULL OR t.id <> $3)
        AND (g.id = t.id_guardia
             OR COALESCE((SELECT e.tipo <> 'salida' FROM turnos_guardias_eventos e
                           WHERE e.id_turno = t.id AND e.id_guardia = g.id AND e.tipo IN ('llegada','salida')
                           ORDER BY e.fecha_hora_evento DESC, e.id DESC LIMIT 1), TRUE))`,
    [condominioId, ids, exceptoTurno],
  );
  return filas ?? [];
}

/** Un guardia no puede estar en dos turnos a la vez. */
export async function exigirGuardiasLibres(
  db: Consultable,
  condominioId: number,
  ids: number[],
  exceptoTurno: number | null = null,
): Promise<void> {
  if (!ids.length) return;
  const ocupados = await guardiasOcupados(db, condominioId, ids, exceptoTurno);
  if (!ocupados.length) return;
  const detalle = ocupados.map((o) =>
    o.id_guardia === o.id_responsable
      ? `${o.nombre} ya está a cargo de otro turno`
      : `${o.nombre} ya está en turno con el responsable ${o.responsable}`,
  );
  throw new ConflictException(
    `No se puede registrar: ${detalle.join('; ')}. Primero debe registrarse su salida o cerrarse ese turno.`,
  );
}
