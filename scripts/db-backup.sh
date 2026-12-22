#!/usr/bin/env bash
# Respaldo completo (esquema + datos + vistas) en formato custom de pg_dump.
# Uso: DATABASE_URL='postgres://user:pass@host:5432/db' ./scripts/db-backup.sh [directorio]
set -euo pipefail
: "${DATABASE_URL:?Define DATABASE_URL (cadena de conexión EXTERNA de Render)}"
DIR="${1:-./backups}"; mkdir -p "$DIR"
OUT="$DIR/sentri_$(date +%Y%m%d_%H%M%S).dump"
# --no-owner/--no-acl: el dueño en la BD nueva de Render será otro usuario
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file="$OUT"
pg_restore --list "$OUT" > "$OUT.toc" && echo "Respaldo OK: $OUT ($(du -h "$OUT" | cut -f1)), $(wc -l < "$OUT.toc") objetos"
# Conteos de referencia para comparar tras restaurar
psql "$DATABASE_URL" -At -c "
SELECT 'usuarios', count(*) FROM usuarios UNION ALL SELECT 'residentes', count(*) FROM residentes UNION ALL
SELECT 'vehiculos', count(*) FROM vehiculos UNION ALL SELECT 'registros_ingreso', count(*) FROM registros_ingreso UNION ALL
SELECT 'auditoria', count(*) FROM auditoria" | tee "$OUT.counts"
