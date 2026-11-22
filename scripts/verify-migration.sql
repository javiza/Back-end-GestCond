-- Verificación post-migración (solo lectura). Uso: psql "$DATABASE_URL" -f scripts/verify-migration.sql
-- Cada bloque debe devolver 0 filas o el valor esperado indicado.
\echo '1) condominios (esperado: >= 1)'
SELECT id, nombre, slug, estado FROM condominios ORDER BY id;
\echo '2) usuarios sin membresía y que NO son super_admin (esperado: 0 filas)'
SELECT u.id, u.email, u.rol::text FROM usuarios u
 WHERE u.rol::text <> 'super_admin' AND NOT EXISTS (SELECT 1 FROM usuario_condominio uc WHERE uc.usuario_id = u.id);
\echo '3) filas por condominio y tabla'
SELECT 'casas' t, condominio_id, count(*) FROM casas GROUP BY 2 UNION ALL
SELECT 'residentes', condominio_id, count(*) FROM residentes GROUP BY 2 UNION ALL
SELECT 'vehiculos', condominio_id, count(*) FROM vehiculos GROUP BY 2 UNION ALL
SELECT 'guardias', condominio_id, count(*) FROM guardias GROUP BY 2 UNION ALL
SELECT 'registros_ingreso', condominio_id, count(*) FROM registros_ingreso GROUP BY 2 ORDER BY 1, 2;
\echo '4) referencias cruzadas existentes (esperado: 0 filas en cada bloque)'
SELECT 'residentes->casas' x, r.id FROM residentes r JOIN casas c ON c.id = r.id_casa WHERE c.condominio_id <> r.condominio_id
UNION ALL SELECT 'vehiculos->casas', v.id FROM vehiculos v JOIN casas c ON c.id = v.id_casa WHERE c.condominio_id <> v.condominio_id
UNION ALL SELECT 'registros->guardias', r.id FROM registros_ingreso r JOIN guardias g ON g.id = r.id_guardia WHERE g.condominio_id <> r.condominio_id
UNION ALL SELECT 'turnos->guardias', t.id FROM turnos t JOIN guardias g ON g.id = t.id_guardia WHERE g.condominio_id <> t.condominio_id;
\echo '5) defaults transitorios de condominio_id aún presentes (tras la fase contract: 0 filas)'
SELECT table_name FROM information_schema.columns
 WHERE table_schema='public' AND column_name='condominio_id' AND column_default IS NOT NULL;
\echo '6) triggers de integridad instalados (esperado: 15)'
SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'trg_tenant_%' OR tgname LIKE 'trg_member_%';
\echo '7) tablas de sesiones/ciclo de vida/titulares (esperado: 5 filas)'
SELECT table_name FROM information_schema.tables WHERE table_schema='public'
 AND table_name IN ('sesiones','password_resets','suscripcion_eventos','solicitudes_titular','planes') ORDER BY 1;
