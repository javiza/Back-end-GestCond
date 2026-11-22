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
