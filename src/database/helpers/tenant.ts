import { QueryRunner } from 'typeorm';

/** Tablas que pertenecen a un condominio (reciben condominio_id NOT NULL). */
export const TENANT_TABLES = [
  'casas',
  'residentes',
  'familiares',
  'vehiculos',
  'guardias',
  'empresas_contratistas',
  'personal_interno',
  'trabajos',
  'turnos',
  'rondas',
  'registros_ingreso',
  'autorizacion_qr',
] as const;

export async function tableExists(
  qr: QueryRunner,
  table: string,
): Promise<boolean> {
  const r = await qr.query(`SELECT to_regclass($1) AS t`, [`public.${table}`]);
  return !!r[0]?.t;
}

export async function columnExists(
  qr: QueryRunner,
  table: string,
  column: string,
): Promise<boolean> {
  const r = await qr.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, column],
  );
  return r.length > 0;
}

/** Id del condominio inicial (el primero creado: el condominio actual de producción). */
export async function firstCondominioId(qr: QueryRunner): Promise<number> {
  const r = await qr.query(
    `SELECT id FROM condominios ORDER BY id ASC LIMIT 1`,
  );
  if (!r.length)
    throw new Error(
      'No existe ningún condominio. ¿Se ejecutó la migración CreateCondominios?',
    );
  return r[0].id;
}

/**
 * Elimina cualquier UNIQUE (constraint o índice único) que cubra EXACTAMENTE `cols`,
 * sin importar su nombre (TypeORM genera UQ_<hash>; los scripts SQL, <tabla>_<col>_key).
 * Devuelve los nombres eliminados.
 */
export async function dropUniqueOn(
  qr: QueryRunner,
  table: string,
  cols: string[],
): Promise<string[]> {
  const sorted = [...cols].sort();
  const rows: { name: string; kind: 'c' | 'i' }[] = await qr.query(
    `
    SELECT con.conname AS name, 'c' AS kind
      FROM pg_constraint con
     WHERE con.conrelid = $1::regclass AND con.contype = 'u'
       AND (SELECT array_agg(att.attname::text ORDER BY att.attname)
              FROM unnest(con.conkey) k
              JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k) = $2::text[]
    UNION ALL
    SELECT i.relname AS name, 'i' AS kind
      FROM pg_index ix
      JOIN pg_class i ON i.oid = ix.indexrelid
     WHERE ix.indrelid = $1::regclass AND ix.indisunique AND NOT ix.indisprimary
       AND ix.indpred IS NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = ix.indexrelid)
       AND (SELECT array_agg(att.attname::text ORDER BY att.attname)
              FROM unnest(ix.indkey::int2[]) k
              JOIN pg_attribute att ON att.attrelid = ix.indrelid AND att.attnum = k) = $2::text[]
    `,
    [`public.${table}`, sorted],
  );
  for (const r of rows) {
    if (r.kind === 'c')
      await qr.query(`ALTER TABLE "${table}" DROP CONSTRAINT "${r.name}"`);
    else await qr.query(`DROP INDEX IF EXISTS "${r.name}"`);
  }
  return rows.map((r) => r.name);
}
