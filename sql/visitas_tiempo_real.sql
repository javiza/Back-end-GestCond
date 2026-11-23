-- Tabla donde Spark Structured Streaming deja el conteo de ingresos por condominio, tipo de visita y
-- ventana de 10 minutos. Spark hace UPSERT sobre la clave primaria, así que no se duplican filas.
-- Ejecutar sobre la base del condominio (sirve tanto para una base nueva como para una ya existente):
--   psql "<cadena de conexión>" -f sql/visitas_tiempo_real.sql
-- Nota: el backend ya la crea/actualiza solo con la migración VisitasTiempoRealMultiTenant (013);
-- este script es para quien prepara la tabla a mano. Requiere la tabla public.condominios.

CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS analytics.visitas_tiempo_real (
  tipo_visita        VARCHAR(20) NOT NULL,
  ventana_inicio     TIMESTAMP   NOT NULL,   -- hora de Chile, igual que registros_ingreso
  ventana_fin        TIMESTAMP   NOT NULL,
  cantidad_ingresos  INTEGER     NOT NULL,
  actualizado_en     TIMESTAMP   NOT NULL DEFAULT (NOW() AT TIME ZONE 'America/Santiago')
);

-- Tabla ya existente (anterior al modo multi-condominio): agrega el condominio y asocia las filas
-- antiguas al primer condominio. DEFAULT transitorio hasta la migración "contract".
DO $$
DECLARE c1 INT;
BEGIN
  SELECT id INTO c1 FROM public.condominios ORDER BY id ASC LIMIT 1;
  IF c1 IS NULL THEN
    RAISE EXCEPTION 'No existe ningún condominio en public.condominios';
  END IF;
  EXECUTE format(
    'ALTER TABLE analytics.visitas_tiempo_real ADD COLUMN IF NOT EXISTS condominio_id INT NOT NULL DEFAULT %s', c1);
END $$;

ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS fk_visitas_tr_condominio;
ALTER TABLE analytics.visitas_tiempo_real
  ADD CONSTRAINT fk_visitas_tr_condominio FOREIGN KEY (condominio_id) REFERENCES public.condominios(id);

-- La clave incluye el condominio: permite el upsert desde Spark sin mezclar ni duplicar filas.
ALTER TABLE analytics.visitas_tiempo_real DROP CONSTRAINT IF EXISTS visitas_tiempo_real_pkey;
ALTER TABLE analytics.visitas_tiempo_real
  ADD CONSTRAINT visitas_tiempo_real_pkey PRIMARY KEY (condominio_id, ventana_inicio, tipo_visita);

CREATE INDEX IF NOT EXISTS idx_visitas_tr_ventana ON analytics.visitas_tiempo_real (ventana_inicio DESC);
CREATE INDEX IF NOT EXISTS idx_visitas_tr_cond_ventana ON analytics.visitas_tiempo_real (condominio_id, ventana_inicio DESC);
