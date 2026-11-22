#!/usr/bin/env bash
# Restaura un respaldo en una BD NUEVA y vacía (nunca sobre la de producción).
# Uso: TARGET_URL='postgres://...nueva...' ./scripts/db-restore.sh backups/sentri_X.dump
set -euo pipefail
: "${TARGET_URL:?Define TARGET_URL (BD nueva de Render)}"
DUMP="${1:?Indica el archivo .dump}"
N=$(psql "$TARGET_URL" -At -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
if [ "$N" != "0" ]; then echo "La BD destino NO está vacía ($N tablas). Aborto."; exit 1; fi
pg_restore --no-owner --no-acl --exit-on-error --dbname="$TARGET_URL" "$DUMP"
echo "Restauración OK. Compara con ${DUMP}.counts:"
psql "$TARGET_URL" -At -c "
SELECT 'usuarios', count(*) FROM usuarios UNION ALL SELECT 'residentes', count(*) FROM residentes UNION ALL
SELECT 'vehiculos', count(*) FROM vehiculos UNION ALL SELECT 'registros_ingreso', count(*) FROM registros_ingreso UNION ALL
SELECT 'auditoria', count(*) FROM auditoria"
