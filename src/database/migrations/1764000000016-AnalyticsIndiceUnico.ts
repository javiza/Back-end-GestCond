import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Permite REFRESH MATERIALIZED VIEW CONCURRENTLY sobre analytics.hechos_ingresos, que exige un
 * índice ÚNICO. Así el refresco cada 10 minutos ya no bloquea las lecturas de analytics.
 *
 * La vista se vuelve a crear con las mismas columnas. El único cambio es que el JOIN a residentes
 * toma como máximo una fila (LATERAL ... LIMIT 1): nada impide que un usuario tenga varios
 * residentes en el mismo condominio, y eso duplicaría ingresos y haría fallar el índice único.
 */
const vista = (joinCasa: string) => `
  CREATE MATERIALIZED VIEW analytics.hechos_ingresos AS
  SELECT r.condominio_id, r.id AS id_registro, r.fecha_hora_ingreso, r.fecha_hora_salida,
    r.patente, r.tipo_vehiculo, r.tipo_visita,
    EXTRACT(EPOCH FROM (COALESCE(r.fecha_hora_salida, NOW()) - r.fecha_hora_ingreso)) / 60 AS minutos_estadia,
    g.nombre AS guardia, ec.nombre_empresa AS empresa_contratista, c.direccion AS casa,
    DATE(r.fecha_hora_ingreso) AS fecha_registro,
    DATE_PART('hour', r.fecha_hora_ingreso) AS hora_ingreso, DATE_PART('hour', r.fecha_hora_salida) AS hora_salida
  FROM public.registros_ingreso r
  LEFT JOIN public.guardias g ON g.id = r.id_guardia
  LEFT JOIN public.empresas_contratistas ec ON ec.id = g.id_empresa_contratista
  LEFT JOIN public.usuarios u ON u.id = g.id_usuario
  ${joinCasa}`;

const CASA_UNA_FILA = `
  LEFT JOIN LATERAL (
    SELECT ca.direccion
    FROM public.residentes res
    LEFT JOIN public.casas ca ON ca.id = res.id_casa AND ca.condominio_id = r.condominio_id
    WHERE res.id_usuario = u.id AND res.condominio_id = r.condominio_id
    ORDER BY (ca.id IS NULL), res.id
    LIMIT 1
  ) c ON TRUE`;

const CASA_ANTERIOR = `
  LEFT JOIN public.residentes res ON res.id_usuario = u.id AND res.condominio_id = r.condominio_id
  LEFT JOIN public.casas c ON c.id = res.id_casa AND c.condominio_id = r.condominio_id`;

export class AnalyticsIndiceUnico1764000000016 implements MigrationInterface {
  name = 'AnalyticsIndiceUnico1764000000016';

  public async up(qr: QueryRunner): Promise<void> {
    await this.recrear(qr, CASA_UNA_FILA);
    await qr.query(
      `CREATE UNIQUE INDEX uq_hechos_registro ON analytics.hechos_ingresos (id_registro)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await this.recrear(qr, CASA_ANTERIOR);
  }

  private async recrear(qr: QueryRunner, joinCasa: string): Promise<void> {
    await qr.query(
      `DROP MATERIALIZED VIEW IF EXISTS analytics.hechos_ingresos`,
    );
    await qr.query(vista(joinCasa));
    await qr.query(
      `CREATE INDEX idx_hechos_fecha ON analytics.hechos_ingresos (fecha_registro)`,
    );
    await qr.query(
      `CREATE INDEX idx_hechos_cond_fecha ON analytics.hechos_ingresos (condominio_id, fecha_registro)`,
    );
  }
}
