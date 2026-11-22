/** Cualquier cosa con .query(sql, params): DataSource, EntityManager o Repository de TypeORM. */
export interface Consultable {
  query(sql: string, params?: any[]): Promise<any>;
}

/**
 * La tabla usuarios no lleva condominio_id: el tenant de un usuario está en usuario_condominio.
 * Devuelve true si el usuario tiene una membresía ACTIVA en ese condominio.
 */
export async function esMiembroActivo(
  db: Consultable,
  usuarioId: number,
  condominioId: number,
): Promise<boolean> {
  const filas = await db.query(
    `SELECT 1 FROM usuario_condominio
      WHERE usuario_id = $1 AND condominio_id = $2 AND activo = TRUE LIMIT 1`,
    [usuarioId, condominioId],
  );
  return filas.length > 0;
}

/**
 * Estados de condominio que NO pueden operar (ni iniciar sesión, ni usar la API, ni el WebSocket).
 * Decisión pendiente de confirmar: hoy se bloquean SUSPENDIDO e INACTIVO. Para bloquear solo los
 * INACTIVO basta quitar 'SUSPENDIDO' de esta lista.
 */
export const ESTADOS_CONDOMINIO_BLOQUEADOS = ['SUSPENDIDO', 'INACTIVO'];

/** Membresía activa en un condominio que además está habilitado (estado no bloqueado). */
export async function esMiembroOperativo(
  db: Consultable,
  usuarioId: number,
  condominioId: number,
): Promise<boolean> {
  const filas = await db.query(
    `SELECT 1 FROM usuario_condominio uc
       JOIN condominios c ON c.id = uc.condominio_id
      WHERE uc.usuario_id = $1 AND uc.condominio_id = $2 AND uc.activo = TRUE
        AND c.estado <> ALL($3::text[])
      LIMIT 1`,
    [usuarioId, condominioId, ESTADOS_CONDOMINIO_BLOQUEADOS],
  );
  return filas.length > 0;
}
