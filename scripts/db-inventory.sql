-- Inventario de la BD (solo lectura): filas de cada tabla y cantidad de objetos.
-- Lo usan db-backup.sh y db-restore.sh para comprobar que lo restaurado coincide con el origen.
SELECT 'filas ' || format('%I.%I', n.nspname, c.relname) || ' ' ||
       (xpath('/row/n/text()', query_to_xml(
          format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind = 'r' AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
 ORDER BY n.nspname, c.relname;
SELECT 'objetos relacion_' || c.relkind::text || ' ' || count(*)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
 GROUP BY c.relkind ORDER BY c.relkind::text;
SELECT 'objetos triggers ' || count(*) FROM pg_trigger WHERE NOT tgisinternal;
SELECT 'objetos restricciones ' || count(*)
  FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
 WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema';
SELECT 'objetos funciones ' || count(*)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema';
