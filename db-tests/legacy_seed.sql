INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES
 ('Admin','11111111-1','admin@x.cl','h','administrador'),
 ('Guardia Uno','22222222-2','g1@x.cl','h','guardia'),
 ('Locatario Uno','33333333-3','l1@x.cl','h','locatario'),
 ('Locatario Dos','44444444-4','l2@x.cl','h','locatario');
INSERT INTO casas (numero, direccion) VALUES ('A-1','Calle 1'),('A-2','Calle 2'),('B-1','Calle 3');
INSERT INTO residentes (nombre, rut, email, id_casa, id_usuario) VALUES
 ('Res Uno','33333333-3','l1@x.cl',1,3), ('Res Dos','44444444-4','l2@x.cl',2,4);
INSERT INTO familiares (nombre, rut, parentesco, id_residente) VALUES ('Fam Uno','55555555-5','Hijo',1);
INSERT INTO vehiculos (patente, tipo_vehiculo, id_casa, id_residente) VALUES ('ABCD12','auto',1,1),('EFGH34','moto',2,2);
INSERT INTO empresas_contratistas (nombre_encargado, nombre_empresa, rut) VALUES ('Enc','Constructora X','76543210-9');
INSERT INTO guardias (nombre, rut, id_usuario, id_empresa_contratista) VALUES ('Guardia Uno','22222222-2',2,1);
INSERT INTO personal_interno (nombre, rut, cargo, id_empresa_contratista) VALUES ('Jardinero','66666666-6','Jardinero',1);
INSERT INTO trabajos (trabajo_realizado, id_personal_interno) VALUES ('Poda',1);
INSERT INTO turnos (observacion_inicio, id_guardia) VALUES ('Inicio',1);
INSERT INTO rondas (observacion_ronda, id_turno) VALUES ('Sin novedades',1);
INSERT INTO autorizacion_qr (codigo_qr, nombre_visita, id_usuario) VALUES ('QR-1','Visita',3);
INSERT INTO registros_ingreso (nombre, rut, patente, autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, fecha_hora_salida, id_guardia, id_autorizacion_qr) VALUES
 ('V1','77777777-7','ZZZZ11','Res Uno','A-1','visita', now()-interval '3 hour', now()-interval '2 hour',1,1),
 ('D1',NULL,NULL,'Res Dos','A-2','delivery', now()-interval '40 minute', NULL,1,NULL),
 ('T1','66666666-6',NULL,'Admin','Areas comunes','trabajador', now()-interval '1 hour', NULL,1,NULL);
REFRESH MATERIALIZED VIEW analytics.hechos_ingresos;
