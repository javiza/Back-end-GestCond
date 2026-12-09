/**
 * Objetos que el esquema original crea además de las tablas (condominio.sql), necesarios para
 * una instalación NUEVA: función y triggers de auditoría, esquema analytics y su vista
 * materializada. Solo se usan al inicializar una BD vacía (ver run-migrations.ts).
 *
 * Todo es repetible: una BD sin la tabla usuarios puede conservar restos en el esquema analytics
 * (o tablas borradas a mano), y eso no debe impedir el arranque.
 */
export const BASELINE_EXTRAS_SQL = `
-- Objetos que condominio.sql crea además de las tablas (triggers de auditoría, esquema analytics)
CREATE OR REPLACE FUNCTION log_auditoria() RETURNS TRIGGER AS $$
DECLARE v_user_id INT;
BEGIN
  BEGIN
    IF TG_OP IN ('INSERT','UPDATE') THEN v_user_id := NEW.id_usuario;
    ELSE v_user_id := OLD.id_usuario; END IF;
  EXCEPTION WHEN others THEN v_user_id := NULL;
  END;
  INSERT INTO auditoria (accion, tabla_afectada, id_usuario) VALUES (TG_OP, TG_TABLE_NAME, v_user_id);
  RETURN COALESCE(NEW, OLD);
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_usuarios ON usuarios;
CREATE TRIGGER trg_audit_usuarios AFTER INSERT OR UPDATE OR DELETE ON usuarios FOR EACH ROW EXECUTE FUNCTION log_auditoria();
DROP TRIGGER IF EXISTS trg_audit_residentes ON residentes;
CREATE TRIGGER trg_audit_residentes AFTER INSERT OR UPDATE OR DELETE ON residentes FOR EACH ROW EXECUTE FUNCTION log_auditoria();
DROP TRIGGER IF EXISTS trg_audit_guardias ON guardias;
CREATE TRIGGER trg_audit_guardias AFTER INSERT OR UPDATE OR DELETE ON guardias FOR EACH ROW EXECUTE FUNCTION log_auditoria();
DROP TRIGGER IF EXISTS trg_audit_empresas_contratistas ON empresas_contratistas;
CREATE TRIGGER trg_audit_empresas_contratistas AFTER INSERT OR UPDATE OR DELETE ON empresas_contratistas FOR EACH ROW EXECUTE FUNCTION log_auditoria();
DROP TRIGGER IF EXISTS trg_audit_registros_ingreso ON registros_ingreso;
CREATE TRIGGER trg_audit_registros_ingreso AFTER INSERT OR UPDATE OR DELETE ON registros_ingreso FOR EACH ROW EXECUTE FUNCTION log_auditoria();

CREATE SCHEMA IF NOT EXISTS analytics;
CREATE MATERIALIZED VIEW IF NOT EXISTS analytics.hechos_ingresos AS
SELECT r.id AS id_registro, r.fecha_hora_ingreso, r.fecha_hora_salida, r.patente, r.tipo_vehiculo, r.tipo_visita,
  EXTRACT(EPOCH FROM (COALESCE(r.fecha_hora_salida, NOW()) - r.fecha_hora_ingreso)) / 60 AS minutos_estadia,
  g.nombre AS guardia, ec.nombre_empresa AS empresa_contratista, c.direccion AS casa,
  DATE(r.fecha_hora_ingreso) AS fecha_registro,
  DATE_PART('hour', r.fecha_hora_ingreso) AS hora_ingreso, DATE_PART('hour', r.fecha_hora_salida) AS hora_salida
FROM public.registros_ingreso r
LEFT JOIN public.guardias g ON g.id = r.id_guardia
LEFT JOIN public.empresas_contratistas ec ON ec.id = g.id_empresa_contratista
LEFT JOIN public.usuarios u ON u.id = g.id_usuario
LEFT JOIN public.residentes res ON res.id_usuario = u.id
LEFT JOIN public.casas c ON c.id = res.id_casa;
CREATE INDEX IF NOT EXISTS idx_hechos_fecha ON analytics.hechos_ingresos (fecha_registro);
-- Forma ORIGINAL (sin condominio_id), igual que hechos_ingresos más arriba: el baseline reproduce el
-- esquema anterior al modo multi-condominio y la migración VisitasTiempoRealMultiTenant (013) la
-- actualiza, tanto en bases nuevas como en las que ya tenían datos.
CREATE TABLE IF NOT EXISTS analytics.visitas_tiempo_real (
  tipo_visita VARCHAR(20) NOT NULL, ventana_inicio TIMESTAMP NOT NULL, ventana_fin TIMESTAMP NOT NULL,
  cantidad_ingresos INTEGER NOT NULL, actualizado_en TIMESTAMP NOT NULL DEFAULT (NOW() AT TIME ZONE 'America/Santiago'),
  PRIMARY KEY (ventana_inicio, tipo_visita));
`;
