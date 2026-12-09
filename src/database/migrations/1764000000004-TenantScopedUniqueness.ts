import { MigrationInterface, QueryRunner } from 'typeorm';
import { columnExists, dropUniqueOn, tableExists } from '../helpers/tenant';

/**
 * Unicidad por condominio.
 *
 * Antes: rut / email / patente eran únicos en TODA la base. En multi-tenant eso impediría que una
 * misma persona (o vehículo) exista en dos condominios (p. ej. un locatario con casa en dos
 * condominios, o un contratista que trabaja en varios): el segundo INSERT fallaría.
 *
 * Ahora: único por (condominio_id, valor) + índice NO único global sobre el valor, para que la
 * plataforma pueda reconocer a la misma persona/vehículo entre condominios.
 *
 * Se mantienen GLOBALES (identidad de la plataforma): usuarios.rut, usuarios.email y
 * autorizacion_qr.codigo_qr.
 */
const TARGETS: { table: string; column: string; globalIdx: boolean }[] = [
  { table: 'residentes', column: 'rut', globalIdx: true },
  { table: 'residentes', column: 'email', globalIdx: true },
  { table: 'familiares', column: 'rut', globalIdx: true },
  { table: 'vehiculos', column: 'patente', globalIdx: true },
  { table: 'guardias', column: 'rut', globalIdx: false }, // ya existe idx_guardias_rut
  { table: 'personal_interno', column: 'rut', globalIdx: true },
  { table: 'empresas_contratistas', column: 'rut', globalIdx: true },
];

export class TenantScopedUniqueness1764000000004 implements MigrationInterface {
  name = 'TenantScopedUniqueness1764000000004';

  public async up(qr: QueryRunner): Promise<void> {
    for (const { table, column, globalIdx } of TARGETS) {
      if (!(await tableExists(qr, table))) continue;
      await dropUniqueOn(qr, table, [column]);
      await qr.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_${table}_cond_${column} ON "${table}" (condominio_id, "${column}")`,
      );
      if (globalIdx) {
        await qr.query(
          `CREATE INDEX IF NOT EXISTS idx_${table}_${column} ON "${table}" ("${column}")`,
        );
      }
    }

    // casas.numero solo existe en bases anteriores (una instalación nueva identifica la casa por
    // su dirección). Si no hay repetidos dentro de un mismo condominio, se impone único por
    // condominio; si los hay, se deja un índice normal y se avisa (hay que depurar los datos).
    if (await columnExists(qr, 'casas', 'numero')) {
      await dropUniqueOn(qr, 'casas', ['numero']);
      const dup = await qr.query(
        `SELECT count(*)::int AS n FROM (
           SELECT 1 FROM casas GROUP BY condominio_id, numero HAVING count(*) > 1) d`,
      );
      if (dup[0].n === 0) {
        await qr.query(
          `CREATE UNIQUE INDEX IF NOT EXISTS uq_casas_cond_numero ON casas (condominio_id, numero)`,
        );
      } else {
        console.warn(
          `[TenantScopedUniqueness] ${dup[0].n} números de casa repetidos dentro del mismo condominio: ` +
            `se crea índice NO único idx_casas_cond_numero. Depura y crea uq_casas_cond_numero manualmente.`,
        );
        await qr.query(
          `CREATE INDEX IF NOT EXISTS idx_casas_cond_numero ON casas (condominio_id, numero)`,
        );
      }
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    for (const { table, column } of TARGETS) {
      if (!(await tableExists(qr, table))) continue;
      const dup = await qr.query(
        `SELECT "${column}" AS v FROM "${table}" WHERE "${column}" IS NOT NULL
          GROUP BY "${column}" HAVING count(*) > 1 LIMIT 3`,
      );
      if (dup.length) {
        throw new Error(
          `No se puede volver a unicidad global: ${table}.${column} tiene valores repetidos entre ` +
            `condominios (ej.: ${dup.map((d: any) => d.v).join(', ')}). Restaura el respaldo previo.`,
        );
      }
    }
    for (const { table, column, globalIdx } of TARGETS) {
      if (!(await tableExists(qr, table))) continue;
      await qr.query(`DROP INDEX IF EXISTS uq_${table}_cond_${column}`);
      if (globalIdx)
        await qr.query(`DROP INDEX IF EXISTS idx_${table}_${column}`);
      await qr.query(
        `ALTER TABLE "${table}" ADD CONSTRAINT uq_${table}_${column} UNIQUE ("${column}")`,
      );
    }
    await qr.query(`DROP INDEX IF EXISTS uq_casas_cond_numero`);
    await qr.query(`DROP INDEX IF EXISTS idx_casas_cond_numero`);
  }
}
