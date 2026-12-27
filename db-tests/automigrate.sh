#!/usr/bin/env bash
# Prueba las migraciones AUTOMÁTICAS al iniciar el backend (BD desechable, nunca producción).
#   PGHOST=localhost PGUSER=postgres ./db-tests/automigrate.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?}"; : "${PGUSER:?}"; export PGPORT="${PGPORT:-5432}"
P="psql -v ON_ERROR_STOP=1 -q"; ok=0; bad=0; PIDS=""
chk(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; ok=$((ok+1)); else echo "FAIL  $1 (esperado $2, obtuve $3)"; bad=$((bad+1)); fi; }
cleanup(){ for p in $PIDS; do kill $p 2>/dev/null; done; for d in am_a am_b am_c am_d; do $P -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null 2>&1; done; }
trap cleanup EXIT
SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n=+/' | head -c 48)
mk(){ $P -d postgres -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" 2>/dev/null; }
start(){ # db port runflag logfile
  DB_HOST="$PGHOST" DB_PORT="$PGPORT" DB_USERNAME="$PGUSER" DB_PASSWORD="${PGPASSWORD:-}" DB_DATABASE="$1" DB_SSL=false \
  env ${EXTRA:-} JWT_SECRET=$SECRET PORT=$2 USE_KAFKA=false RUN_MIGRATIONS=$3 node dist/main.js > "$4" 2>&1 & echo $!; }
up(){ for i in $(seq 1 40); do curl -s -o /dev/null localhost:$1/api && return 0; sleep 1; done; return 1; }
N_MIG=$(ls src/database/migrations/*.ts | wc -l)
n_mig(){ $P -d "$1" -At -c "select count(*) from typeorm_migrations" 2>/dev/null || echo 0; }

# 1) BD con esquema ANTIGUO + dos instancias arrancando a la vez (carrera)
mk am_a; DB_DATABASE=am_a node db-tests/sync_legacy.js am_a && $P -d am_a -f db-tests/legacy_extras.sql && $P -d am_a -f db-tests/legacy_seed.sql
P1=$(start am_a 3061 true /tmp/am1.log); P2=$(start am_a 3062 true /tmp/am2.log); PIDS="$P1 $P2"
chk "instancia 1 arranca" 0 "$(up 3061; echo $?)"; chk "instancia 2 arranca" 0 "$(up 3062; echo $?)"
chk "se aplicaron las $N_MIG migraciones (una sola vez)" "$N_MIG" "$(n_mig am_a)"
chk "solo UNA instancia ejecutó migraciones" 1 "$(grep -l 'Migraciones completadas' /tmp/am1.log /tmp/am2.log | wc -l)"
chk "datos previos intactos (3 registros de ingreso)" 3 "$($P -d am_a -At -c 'select count(*) from registros_ingreso')"
chk "datos asignados al condominio 1" 0 "$($P -d am_a -At -c 'select count(*) from registros_ingreso where condominio_id<>1')"
chk "la fase contract NO se ejecutó sola" 0 "$($P -d am_a -At -c "select count(*) from information_schema.tables where table_name='typeorm_migrations_contract'")"
kill $P1 $P2 2>/dev/null; wait 2>/dev/null; sleep 1

# 2) Reinicio: nada pendiente
P3=$(start am_a 3063 true /tmp/am3.log); PIDS="$P3"; up 3063
chk "reinicio: 'sin migraciones pendientes'" 1 "$(grep -c 'no hay migraciones pendientes' /tmp/am3.log)"
chk "reinicio: sigue habiendo $N_MIG" "$N_MIG" "$(n_mig am_a)"
kill $P3 2>/dev/null; wait 2>/dev/null

# 3) RUN_MIGRATIONS=false no migra
mk am_b; node db-tests/sync_legacy.js am_b
P4=$(start am_b 3064 false /tmp/am4.log); PIDS="$P4"; up 3064
chk "RUN_MIGRATIONS=false: no migra" 0 "$(n_mig am_b)"
kill $P4 2>/dev/null; wait 2>/dev/null

# 4) BD vacía en PRODUCCIÓN: la app NO arranca y explica por qué
mk am_c
EXTRA="NODE_ENV=production" P5=$(start am_c 3065 true /tmp/am5.log); sleep 8
chk "BD vacía + producción: no abre el puerto" 1 "$(curl -s -o /dev/null localhost:3065/api && echo 0 || echo 1)"
chk "BD vacía + producción: mensaje claro" 1 "$(grep -q 'base de datos está vacía' /tmp/am5.log && echo 1 || echo 0)"
chk "BD vacía + producción: no creó nada" 0 "$($P -d am_c -At -c "select count(*) from information_schema.tables where table_schema='public'")"

# 5) BD vacía en DESARROLLO: crea esquema + migraciones + administrador inicial
mk am_d
EXTRA="NODE_ENV=development INITIAL_ADMIN_EMAIL=dev@registeria.local INITIAL_ADMIN_PASSWORD=Dev#Clave2026" P6=$(start am_d 3066 true /tmp/am6.log); PIDS="$PIDS $P6"
chk "BD vacía + desarrollo: arranca" 0 "$(up 3066; echo $?)"
chk "  esquema base + $N_MIG migraciones" "$N_MIG" "$(n_mig am_d)"
chk "  condominio inicial creado" 1 "$($P -d am_d -At -c 'select count(*) from condominios')"
chk "  administrador inicial con membresía" 1 "$($P -d am_d -At -c "select count(*) from usuarios u join usuario_condominio uc on uc.usuario_id=u.id where u.email='dev@registeria.local'")"
chk "  login del administrador inicial" 1 "$(curl -s -X POST localhost:3066/auth/login -H 'content-type: application/json' -d '{"email":"dev@registeria.local","password":"Dev#Clave2026"}' | grep -c access_token)"
chk "  vista de analytics creada" 1 "$($P -d am_d -At -c "select count(*) from pg_matviews where matviewname='hechos_ingresos'")"
echo "== $ok pasan, $bad fallan"; [ $bad -eq 0 ]
