import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Analytics multi-condominio: redefine la vista materializada analytics.hechos_ingresos con
 * condominio_id (las consultas del backend filtran siempre por ese campo) y hace que los JOIN
 * a residentes/casas sean del MISMO condominio del registro.
 *
 * Una vista materializada no admite ALTER ... ADD COLUMN: se elimina y se vuelve a crear
 * (se rellena al crearla, así que no hace falta refrescarla después).
 */
const COLUMNAS_COMUNES = `
  r.id AS id_registro, r.fecha_hora_ingreso, r.fecha_hora_salida, r.patente, r.tipo_vehiculo, r.tipo_visita,
  EXTRACT(EPOCH FROM (COALESCE(r.fecha_hora_salida, NOW()) - r.fecha_hora_ingreso)) / 60 AS minutos_estadia,
  g.nombre AS guardia, ec.nombre_empresa AS empresa_contratista, c.direccion AS casa,
  DATE(r.fecha_hora_ingreso) AS fecha_registro,
  DATE_PART('hour', r.fecha_hora_ingreso) AS hora_ingreso, DATE_PART('hour', r.fecha_hora_salida) AS hora_salida`;

export class AnalyticsMultiTenant1764000000012 implements MigrationInterface {
  name = 'AnalyticsMultiTenant1764000000012';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`CREATE SCHEMA IF NOT EXISTS analytics`);
    await qr.query(
      `DROP MATERIALIZED VIEW IF EXISTS analytics.hechos_ingresos`,
    );
    await qr.query(`
      CREATE MATERIALIZED VIEW analytics.hechos_ingresos AS
      SELECT r.condominio_id, ${COLUMNAS_COMUNES}
      FROM public.registros_ingreso r
      LEFT JOIN public.guardias g ON g.id = r.id_guardia
      LEFT JOIN public.empresas_contratistas ec ON ec.id = g.id_empresa_contratista
      LEFT JOIN public.usuarios u ON u.id = g.id_usuario
      LEFT JOIN public.residentes res ON res.id_usuario = u.id AND res.condominio_id = r.condominio_id
      LEFT JOIN public.casas c ON c.id = res.id_casa AND c.condominio_id = r.condominio_id`);
    await qr.query(
      `CREATE INDEX idx_hechos_fecha ON analytics.hechos_ingresos (fecha_registro)`,
    );
    await qr.query(
      `CREATE INDEX idx_hechos_cond_fecha ON analytics.hechos_ingresos (condominio_id, fecha_registro)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    // Vista original (sin condominio_id), como la crea el baseline.
    await qr.query(
      `DROP MATERIALIZED VIEW IF EXISTS analytics.hechos_ingresos`,
    );
    await qr.query(`
      CREATE MATERIALIZED VIEW analytics.hechos_ingresos AS
      SELECT ${COLUMNAS_COMUNES}
      FROM public.registros_ingreso r
      LEFT JOIN public.guardias g ON g.id = r.id_guardia
      LEFT JOIN public.empresas_contratistas ec ON ec.id = g.id_empresa_contratista
      LEFT JOIN public.usuarios u ON u.id = g.id_usuario
      LEFT JOIN public.residentes res ON res.id_usuario = u.id
      LEFT JOIN public.casas c ON c.id = res.id_casa`);
    await qr.query(
      `CREATE INDEX idx_hechos_fecha ON analytics.hechos_ingresos (fecha_registro)`,
    );
  }
}
