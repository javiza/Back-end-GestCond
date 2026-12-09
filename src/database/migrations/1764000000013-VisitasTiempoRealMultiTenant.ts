import { MigrationInterface, QueryRunner } from 'typeorm';
import { firstCondominioId, tableExists } from '../helpers/tenant';

/**
 * analytics.visitas_tiempo_real (la llena Spark Structured Streaming) pasa a ser por condominio:
 * se agrega condominio_id y la clave primaria incluye el condominio, porque dos condominios
 * pueden tener ingresos del mismo tipo en la misma ventana de 10 minutos.
 *
 * - Las filas existentes (anteriores al modo multi-condominio) se asocian al condominio #1.
 * - El DEFAULT es TRANSITORIO (expand/contract): permite que un Spark antiguo, que aún no envía
 *   condominio_id, siga escribiendo. La migración "contract" lo elimina.
 * - Es idempotente: sirve igual sobre la tabla original del baseline que sobre una ya migrada.
 */
export class VisitasTiempoRealMultiTenant1764000000013
  implements MigrationInterface
{
  name = 'VisitasTiempoRealMultiTenant1764000000013';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`CREATE SCHEMA IF NOT EXISTS analytics`);
    const existe = await qr.query(
      `SELECT to_regclass('analytics.visitas_tiempo_real') AS t`,
    );
    if (!existe[0]?.t) {
      // BD sin la tabla (no pasó por el baseline ni por scripts/sql/visitas_tiempo_real.sql): se crea ya multi-tenant.
      await qr.query(`
        CREATE TABLE analytics.visitas_tiempo_real (
          tipo_visita        VARCHAR(20) NOT NULL,
          ventana_inicio     TIMESTAMP   NOT NULL,
          ventana_fin        TIMESTAMP   NOT NULL,
          cantidad_ingresos  INTEGER     NOT NULL,
          actualizado_en     TIMESTAMP   NOT NULL DEFAULT (NOW() AT TIME ZONE 'America/Santiago')
        )`);
    }
    if (!(await tableExists(qr, 'condominios'))) {
      throw new Error(
        'Falta la tabla condominios: ¿se ejecutó la migración CreateCondominios?',
      );
    }

    const t1 = await firstCondominioId(qr);
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real ADD COLUMN IF NOT EXISTS condominio_id INT NOT NULL DEFAULT ${t1}`,
    );
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS fk_visitas_tr_condominio`,
    );
    // Una tabla que sobrevivió a una reinstalación puede traer filas de condominios que ya no
    // existen: se apartan (no se pierden) para poder crear la clave foránea.
    const huerfanas = `condominio_id NOT IN (SELECT id FROM public.condominios)`;
    const [{ n }] = await qr.query(
      `SELECT count(*)::int AS n FROM analytics.visitas_tiempo_real WHERE ${huerfanas}`,
    );
    if (n > 0) {
      await qr.query(
        `CREATE TABLE IF NOT EXISTS analytics.visitas_tiempo_real_huerfanas
           (LIKE analytics.visitas_tiempo_real)`,
      );
      await qr.query(
        `INSERT INTO analytics.visitas_tiempo_real_huerfanas
           SELECT * FROM analytics.visitas_tiempo_real WHERE ${huerfanas}`,
      );
      await qr.query(
        `DELETE FROM analytics.visitas_tiempo_real WHERE ${huerfanas}`,
      );
    }
    await qr.query(`
      ALTER TABLE analytics.visitas_tiempo_real
        ADD CONSTRAINT fk_visitas_tr_condominio FOREIGN KEY (condominio_id) REFERENCES public.condominios(id)`);

    // La PK vieja (ventana_inicio, tipo_visita) mezclaría condominios: se reemplaza.
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS visitas_tiempo_real_pkey`,
    );
    await qr.query(`
      ALTER TABLE analytics.visitas_tiempo_real
        ADD CONSTRAINT visitas_tiempo_real_pkey PRIMARY KEY (condominio_id, ventana_inicio, tipo_visita)`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_visitas_tr_cond_ventana
        ON analytics.visitas_tiempo_real (condominio_id, ventana_inicio DESC)`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    // Vuelve a la forma original. Si hay filas de varios condominios para la misma ventana y tipo,
    // se suman (la PK original no distingue condominios).
    await qr.query(
      `DROP INDEX IF EXISTS analytics.idx_visitas_tr_cond_ventana`,
    );
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS visitas_tiempo_real_pkey`,
    );
    await qr.query(`
      CREATE TEMP TABLE _vtr AS
        SELECT tipo_visita, ventana_inicio, MAX(ventana_fin) AS ventana_fin,
               SUM(cantidad_ingresos)::int AS cantidad_ingresos, MAX(actualizado_en) AS actualizado_en
          FROM analytics.visitas_tiempo_real GROUP BY tipo_visita, ventana_inicio`);
    await qr.query(`DELETE FROM analytics.visitas_tiempo_real`);
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS fk_visitas_tr_condominio`,
    );
    await qr.query(
      `ALTER TABLE analytics.visitas_tiempo_real DROP COLUMN IF EXISTS condominio_id`,
    );
    await qr.query(`
      INSERT INTO analytics.visitas_tiempo_real (tipo_visita, ventana_inicio, ventana_fin, cantidad_ingresos, actualizado_en)
        SELECT tipo_visita, ventana_inicio, ventana_fin, cantidad_ingresos, actualizado_en FROM _vtr`);
    await qr.query(`DROP TABLE _vtr`);
    await qr.query(`
      ALTER TABLE analytics.visitas_tiempo_real
        ADD CONSTRAINT visitas_tiempo_real_pkey PRIMARY KEY (ventana_inicio, tipo_visita)`);
  }
}
