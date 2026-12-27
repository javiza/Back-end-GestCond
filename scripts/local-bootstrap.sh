#!/usr/bin/env bash
# Crea una BD LOCAL de pruebas desde cero: esquema actual (desde las entidades) + objetos de
# auditoría/analytics + las migraciones multi-tenant + usuarios de prueba.
# Úsalo cuando NO quieras restaurar un respaldo real. Requiere .env (ver .env.example),
# PostgreSQL local corriendo y `npm install` hecho.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
export PGHOST="$DB_HOST" PGPORT="$DB_PORT" PGUSER="$DB_USERNAME" PGPASSWORD="$DB_PASSWORD"
: "${SEED_ADMIN_PASSWORD:?}"; : "${SEED_GUARDIA_PASSWORD:?}"
case "$DB_HOST" in localhost|127.0.0.1) ;; *) echo "Solo se permite BD local (DB_HOST=$DB_HOST). Aborto."; exit 1;; esac
N=$(psql -d "$DB_DATABASE" -At -c "select count(*) from information_schema.tables where table_schema='public'")
[ "$N" = "0" ] || { echo "La BD $DB_DATABASE ya tiene $N tablas. Usa una vacía (docker compose down -v para reiniciar)."; exit 1; }
echo ">> compilando"; npm run -s build
echo ">> esquema actual (desde entidades)"; node db-tests/sync_legacy.js "$DB_DATABASE"
psql -v ON_ERROR_STOP=1 -q -d "$DB_DATABASE" -f db-tests/legacy_extras.sql
echo ">> migraciones"; npm run -s migration:run | grep -E "executed successfully|rror"
echo ">> usuarios de prueba"
HA=$(node -e "console.log(require('bcryptjs').hashSync(process.env.SEED_ADMIN_PASSWORD,10))")
HG=$(node -e "console.log(require('bcryptjs').hashSync(process.env.SEED_GUARDIA_PASSWORD,10))")
psql -v ON_ERROR_STOP=1 -q -d "$DB_DATABASE" <<SQL
INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES
 ('Admin Prueba','11111111-1','admin@registeria.local','$HA','administrador'),
 ('Guardia Prueba','22222222-2','guardia@registeria.local','$HG','guardia'),
 ('Locatario Prueba','33333333-3','locatario@registeria.local','$HG','locatario');
INSERT INTO guardias (nombre, rut, id_usuario) VALUES ('Guardia Prueba','22222222-2',
 (SELECT id FROM usuarios WHERE email='guardia@registeria.local'));
SQL
psql -q -d "$DB_DATABASE" -f scripts/verify-migration.sql | grep -E "^\s+[0-9]+ \||rows|count" | head -12
echo
echo "Listo. Usuarios: admin@registeria.local ($SEED_ADMIN_PASSWORD) · guardia@registeria.local y locatario@registeria.local ($SEED_GUARDIA_PASSWORD)"
