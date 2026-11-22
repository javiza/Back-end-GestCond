\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE c2 int; casa2 int; ok boolean; n int; ucA int;
BEGIN
  INSERT INTO condominios (nombre, slug) VALUES ('Condominio B','cond-b') RETURNING id INTO c2;

  -- 1) Misma persona (RUT) y misma patente en OTRO condominio: PERMITIDO
  INSERT INTO casas (numero, direccion, condominio_id) VALUES ('A-1','Otra calle', c2) RETURNING id INTO casa2;  -- mismo número en otro condominio
  INSERT INTO residentes (nombre, rut, email, id_casa, condominio_id) VALUES ('Res Uno (B)','33333333-3','l1@x.cl', casa2, c2);
  INSERT INTO vehiculos (patente, tipo_vehiculo, id_casa, condominio_id) VALUES ('ABCD12','auto', casa2, c2);
  RAISE NOTICE 'OK mismo RUT/patente/n° casa en 2 condominios';

  -- 2) Duplicado dentro del MISMO condominio: BLOQUEADO
  ok := false;
  BEGIN INSERT INTO vehiculos (patente, tipo_vehiculo, id_casa, condominio_id) VALUES ('ABCD12','auto', casa2, c2);
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: patente duplicada en mismo condominio fue aceptada'; END IF;
  RAISE NOTICE 'OK duplicado en mismo condominio bloqueado';

  -- 3) Referencia cruzada (residente de cond 1 -> casa de cond B): BLOQUEADA
  ok := false;
  BEGIN INSERT INTO residentes (nombre, rut, email, id_casa, condominio_id) VALUES ('Cruzado','99999999-9','c@x.cl', casa2, 1);
  EXCEPTION WHEN integrity_constraint_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: referencia entre condominios aceptada'; END IF;
  RAISE NOTICE 'OK referencia cruzada bloqueada (id_casa)';

  -- 3b) cruce vía UPDATE de una FK existente
  ok := false;
  BEGIN UPDATE vehiculos SET id_casa = casa2 WHERE patente='ABCD12' AND condominio_id = 1;
  EXCEPTION WHEN integrity_constraint_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: UPDATE cruzado aceptado'; END IF;
  RAISE NOTICE 'OK UPDATE cruzado bloqueado';

  -- 3c) registro de ingreso con guardia de otro condominio
  ok := false;
  BEGIN INSERT INTO registros_ingreso (autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, id_guardia, condominio_id)
        VALUES ('x','y','visita', now(), 1, c2);
  EXCEPTION WHEN integrity_constraint_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: ingreso con guardia ajeno aceptado'; END IF;
  RAISE NOTICE 'OK ingreso con guardia de otro condominio bloqueado';

  -- 4) Usuario que NO pertenece al condominio B no puede ligarse a un residente de B
  ok := false;
  BEGIN INSERT INTO residentes (nombre, rut, email, id_casa, id_usuario, condominio_id) VALUES ('Sin membresía','88888888-8','m@x.cl', casa2, 3, c2);
  EXCEPTION WHEN integrity_constraint_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: usuario sin membresía ligado a otro condominio'; END IF;
  -- ...pero un ADMIN con membresía en ambos sí (administrador multi-condominio)
  INSERT INTO usuario_condominio (usuario_id, condominio_id) VALUES (1, c2);
  INSERT INTO guardias (nombre, rut, id_usuario, condominio_id) VALUES ('Admin-guardia B','11111111-1', 1, c2);
  RAISE NOTICE 'OK membresía: bloquea ajeno, permite administrador con 2 condominios';

  -- 5) El backend ANTIGUO (sin condominio_id) sigue insertando en el condominio 1 (DEFAULT transitorio)
  INSERT INTO casas (numero, direccion) VALUES ('Z-9','Legacy insert');
  SELECT condominio_id INTO n FROM casas WHERE numero='Z-9'; IF n<>1 THEN RAISE EXCEPTION 'default tenant=%',n; END IF;
  RAISE NOTICE 'OK backend antiguo inserta en tenant 1';

  -- 5b) Usuario creado por el backend antiguo recibe membresía automática en el condominio 1
  INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES ('Creado legacy','10101010-1','legacy@x.cl','h','guardia') RETURNING id INTO ucA;
  SELECT count(*) INTO n FROM usuario_condominio WHERE usuario_id = ucA AND condominio_id = 1 AND es_principal; IF n<>1 THEN RAISE EXCEPTION 'usuario legacy sin membresía'; END IF;
  RAISE NOTICE 'OK usuario creado por backend antiguo obtiene membresía';

  -- 6) Auditoría nueva: condominio y registro_id
  SELECT count(*) INTO n FROM auditoria WHERE tabla_afectada='vehiculos' AND condominio_id = c2 AND registro_id IS NOT NULL; IF n<1 THEN RAISE EXCEPTION 'auditoria sin tenant/registro_id'; END IF;
  RAISE NOTICE 'OK auditoría registra condominio y registro_id';

  -- 7) Una suscripción vigente por condominio
  INSERT INTO suscripciones (condominio_id, plan_id, estado) VALUES (c2, 1, 'TRIAL');
  ok := false;
  BEGIN INSERT INTO suscripciones (condominio_id, plan_id, estado) VALUES (c2, 2, 'ACTIVE');
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FALLA: 2 suscripciones vigentes'; END IF;
  RAISE NOTICE 'OK una suscripción vigente por condominio';
END $$;
-- 8) La vista materializada del dashboard/Spark sigue funcionando
REFRESH MATERIALIZED VIEW analytics.hechos_ingresos;
SELECT 'hechos_ingresos filas', count(*) FROM analytics.hechos_ingresos;
ROLLBACK;
