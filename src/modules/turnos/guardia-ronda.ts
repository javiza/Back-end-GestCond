import type { Consultable } from '../../common/tenant/membresia';

/**
 * Turno en curso donde este guardia acompaña al responsable (no está a cargo) y sigue presente:
 * todos los que se suman al turno hacen ronda. Si se registró su salida pierde el acceso.
 * Devuelve el id del turno o null.
 */
export async function turnoComoRondero(
  db: Consultable,
  idGuardia: number,
  condominioId: number,
): Promise<number | null> {
  const filas = await db.query(
    `SELECT t.id FROM turnos t
      WHERE t.condominio_id = $2 AND t.observacion_termino IS NULL AND t.id_guardia <> $1
        AND EXISTS (SELECT 1 FROM turnos_guardias_apoyo a WHERE a.id_turno = t.id AND a.id_guardia = $1)
        AND COALESCE((SELECT e.tipo <> 'salida' FROM turnos_guardias_eventos e
                       WHERE e.id_turno = t.id AND e.id_guardia = $1 AND e.tipo IN ('llegada','salida')
                       ORDER BY e.fecha_hora_evento DESC, e.id DESC LIMIT 1), TRUE)
      ORDER BY t.id DESC LIMIT 1`,
    [idGuardia, condominioId],
  );
  return filas?.[0]?.id ?? null;
}
