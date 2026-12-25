#!/usr/bin/env bash
# Prueba las migraciones en una BD DESECHABLE de un PostgreSQL local (nunca en producción).
# Requisitos: npm run build hecho; variables PGHOST PGPORT PGUSER (PGPASSWORD si aplica).
#   PGHOST=localhost PGUSER=postgres ./db-tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?}"; : "${PGUSER:?}"; export PGPORT="${PGPORT:-5432}"
DB="sentri_migtest_$$"; P="psql -v ON_ERROR_STOP=1 -q"
trap '$P -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null' EXIT
$P -d postgres -c "CREATE DATABASE $DB"
node db-tests/sync_legacy.js "$DB"
$P -d "$DB" -f db-tests/legacy_extras.sql
# Las tablas que crean las migraciones no existían en la versión antigua: se quitan para que las creen ellas
for t in $(grep -ohiE 'CREATE TABLE (IF NOT EXISTS )?[a-z_."]+' src/database/migrations/*.ts | awk '{print $NF}' | sort -u); do
  $P -d "$DB" -c "SET client_min_messages=warning; DROP TABLE IF EXISTS $t CASCADE"
done
$P -d "$DB" -f db-tests/legacy_seed.sql
export DB_HOST="$PGHOST" DB_PORT="$PGPORT" DB_USERNAME="$PGUSER" DB_PASSWORD="${PGPASSWORD:-}" DB_DATABASE="$DB" DB_SSL=false
echo ">> subir"; npm run -s migration:run | grep -E "executed successfully|rror"
echo ">> verificar"; $P -d "$DB" -f scripts/verify-migration.sql >/dev/null && echo ok
echo ">> comportamiento (aislamiento)"; $P -d "$DB" -f db-tests/verify_behavior.sql 2>&1 | grep -E "NOTICE:  OK|ERROR|FALLA"
echo ">> contract subir/bajar"; npm run -s migration:contract:run | grep -E "executed|rror"; npm run -s migration:contract:revert | grep -E "reverted|rror"
N_MIG=$(ls src/database/migrations/*.ts | wc -l)  # una bajada por migración, sin cifra fija
echo ">> bajar todo ($N_MIG migraciones)"; for _ in $(seq 1 "$N_MIG"); do npm run -s migration:revert | grep -E "reverted|rror"; done
echo "TODO OK"
