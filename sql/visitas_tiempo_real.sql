-- Tabla donde Spark Structured Streaming deja el conteo de ingresos por ventana de 10 minutos.
-- Ejecutar una vez sobre la base del condominio:
--   psql "<cadena de conexión>" -f backend/sql/visitas_tiempo_real.sql
-- (el backend tiene synchronize:false, así que esta tabla no se crea sola)

CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS analytics.visitas_tiempo_real (
  tipo_visita        VARCHAR(20) NOT NULL,
  ventana_inicio     TIMESTAMP   NOT NULL,   -- hora de Chile, igual que registros_ingreso
  ventana_fin        TIMESTAMP   NOT NULL,
  cantidad_ingresos  INTEGER     NOT NULL,
  actualizado_en     TIMESTAMP   NOT NULL DEFAULT (NOW() AT TIME ZONE 'America/Santiago'),
  PRIMARY KEY (ventana_inicio, tipo_visita)  -- permite el upsert desde Spark sin duplicar filas
);

CREATE INDEX IF NOT EXISTS idx_visitas_tr_ventana ON analytics.visitas_tiempo_real (ventana_inicio DESC);
