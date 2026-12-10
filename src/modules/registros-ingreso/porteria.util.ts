/**
 * Nombre de la portería donde se hizo cada ingreso. Solo se informa cuando el condominio tiene más
 * de una portería (con una sola no aporta nada). Es un dato accesorio: si la consulta falla, la
 * lista se entrega igual, sin portería.
 */
export interface ConsultaSql {
  query(sql: string, params?: any[]): Promise<any>;
}

export interface PorteriaRef {
  id: number;
  nombre: string;
}

/** Porterías del condominio (por id), o `null` si tiene una sola o ninguna. */
export async function porteriasSiHayVarias(
  db: ConsultaSql,
  condominioId: number,
): Promise<Map<number, string> | null> {
  try {
    const filas: { id: number; nombre: string }[] = await db.query(
      `SELECT id, nombre FROM porterias WHERE condominio_id = $1`,
      [condominioId],
    );
    if (!Array.isArray(filas) || filas.length < 2) return null;
    return new Map(filas.map((f) => [Number(f.id), f.nombre]));
  } catch {
    return null;
  }
}

export function porteriaDe(
  mapa: Map<number, string> | null,
  idPorteria?: number | null,
): PorteriaRef | null {
  if (!mapa || !idPorteria) return null;
  const nombre = mapa.get(Number(idPorteria));
  return nombre ? { id: Number(idPorteria), nombre } : null;
}

/** Agrega `porteria: { id, nombre } | null` a cada registro. */
export async function conPorteria<T extends { id_porteria?: number | null }>(
  db: ConsultaSql,
  registros: T[],
  condominioId: number,
): Promise<(T & { porteria: PorteriaRef | null })[]> {
  const mapa = await porteriasSiHayVarias(db, condominioId);
  return registros.map((r) => ({
    ...r,
    porteria: porteriaDe(mapa, r.id_porteria),
  }));
}
