#!/usr/bin/env bash
# Prueba de integración HTTP: BD desechable migrada + backend real + peticiones.
# Requisitos: npm run build; PostgreSQL local; PGHOST PGUSER (PGPORT, PGPASSWORD).
#   PGHOST=localhost PGUSER=postgres ./db-tests/integration.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?}"; : "${PGUSER:?}"; export PGPORT="${PGPORT:-5432}"
DB="sentri_itest_$$"; PORT=3055; B=localhost:$PORT; P="psql -v ON_ERROR_STOP=1 -q"
SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n=+/' | head -c 48)
cleanup(){ [ -n "${SRV:-}" ] && kill $SRV 2>/dev/null; $P -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null 2>&1; }
trap cleanup EXIT
$P -d postgres -c "CREATE DATABASE $DB" && node db-tests/sync_legacy.js "$DB" && $P -d "$DB" -f db-tests/legacy_extras.sql
export DB_HOST="$PGHOST" DB_PORT="$PGPORT" DB_USERNAME="$PGUSER" DB_PASSWORD="${PGPASSWORD:-}" DB_DATABASE="$DB" DB_SSL=false
npm run -s migration:run >/dev/null || { echo "FALLÓ la migración"; exit 1; }
H=$(node -e "console.log(require('bcryptjs').hashSync('Clave#2026a',10))")
$P -d "$DB" <<SQL
INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES
 ('Admin','11111111-1','admin@x.cl','$H','administrador'),('Guardia','22222222-2','g1@x.cl','$H','guardia'),
 ('Locatario','33333333-3','l1@x.cl','$H','locatario'),('Locatario2','44444444-4','l2@x.cl','$H','locatario');
INSERT INTO guardias (nombre, rut, id_usuario) VALUES ('Guardia','22222222-2',2);
SQL
JWT_SECRET=$SECRET PORT=$PORT NODE_ENV=development USE_KAFKA=false CORS_ORIGINS=http://localhost:4200 node dist/main.js >/tmp/itest.log 2>&1 & SRV=$!
for i in $(seq 1 30); do curl -s -o /dev/null localhost:$PORT/api && break; sleep 1; done
sign(){ node -e "console.log(require('jsonwebtoken').sign({sub:$1,email:'$2',rol:'$3',nombre:'x'},'$SECRET',{expiresIn:'1h'}))"; }
TA=$(sign 1 admin@x.cl administrador); TG=$(sign 2 g1@x.cl guardia); TL=$(sign 3 l1@x.cl locatario)
ok=0; bad=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; ok=$((ok+1)); else echo "FAIL  $1 (esperado $2, obtuve $3)"; bad=$((bad+1)); fi; }
code(){ curl -s -o /tmp/body -w "%{http_code}" "$@"; }
J='content-type: application/json'
login(){ curl -s -X POST $B/auth/login -H "$J" -d "{\"email\":\"$1\",\"password\":\"$2\"}"; }
msg(){ python3 -c 'import sys,json;print(json.load(sys.stdin).get("message"))'; }

chk "login válido entrega token" 1 "$(login admin@x.cl 'Clave#2026a' | python3 -c 'import sys,json;print(1 if json.load(sys.stdin).get("access_token") else 0)')"
chk "login: usuario inexistente y clave mala dan el mismo mensaje" "$(login noexiste@x.cl 'Clave#2026a' | msg)" "$(login admin@x.cl mala | msg)"
chk "login: email inválido -> 400 (ValidationPipe)" 400 "$(code -X POST $B/auth/login -H "$J" -d '{"email":"x","password":""}')"
chk "sin token -> 401" 401 "$(code $B/usuarios)"
chk "admin GET /usuarios -> 200" 200 "$(code $B/usuarios -H "Authorization: Bearer $TA")"
chk "locatario GET /usuarios -> 403" 403 "$(code $B/usuarios -H "Authorization: Bearer $TL")"
chk "guardia GET /usuarios -> 403" 403 "$(code $B/usuarios -H "Authorization: Bearer $TG")"
chk "locatario GET /usuarios/1 -> 403" 403 "$(code $B/usuarios/1 -H "Authorization: Bearer $TL")"
chk "locatario GET /familiares -> 403" 403 "$(code $B/familiares -H "Authorization: Bearer $TL")"
chk "guardia GET /familiares -> 200" 200 "$(code $B/familiares -H "Authorization: Bearer $TG")"
chk "locatario GET /vehiculos/1 -> 403" 403 "$(code $B/vehiculos/1 -H "Authorization: Bearer $TL")"
chk "locatario ve QR de otro usuario -> 403" 403 "$(code $B/autorizacion-qr/usuario/4 -H "Authorization: Bearer $TL")"
chk "locatario ve sus propios QR -> 200" 200 "$(code $B/autorizacion-qr/usuario/3 -H "Authorization: Bearer $TL")"
chk "crear usuario inválido -> 400" 400 "$(code -X POST $B/usuarios -H "Authorization: Bearer $TA" -H "$J" -d '{"nombre":"","email":"no","password":"123"}')"
chk "crear usuario válido -> 201" 201 "$(code -X POST $B/usuarios -H "Authorization: Bearer $TA" -H "$J" -d '{"nombre":"Nuevo","rut":"55555555-5","email":"nuevo@x.cl","password":"Abcd#1234","rol":"guardia"}')"
chk "la respuesta NO incluye el hash de contraseña" 0 "$(grep -c -E 'password|\$2[aby]\$' /tmp/body)"
chk "usuario creado por el backend actual recibe membresía" 1 "$($P -d "$DB" -At -c "select count(*) from usuario_condominio uc join usuarios u on u.id=uc.usuario_id where u.email='nuevo@x.cl'")"
$P -d "$DB" -qc "UPDATE usuarios SET activo=false WHERE email='g1@x.cl'"
chk "usuario desactivado: su token deja de valer -> 401" 401 "$(code $B/familiares -H "Authorization: Bearer $TG")"
FORGED=$(node -e "console.log(require('jsonwebtoken').sign({sub:1,email:'admin@x.cl',rol:'administrador',nombre:'x'},'default_secret'))")
chk "token forjado con 'default_secret' -> 401" 401 "$(code $B/usuarios -H "Authorization: Bearer $FORGED")"
chk "helmet activo (X-Content-Type-Options)" nosniff "$(curl -sI $B/api | tr -d '\r' | awk -F': ' 'tolower($1)=="x-content-type-options"{print $2}')"
sleep 61  # reinicia la ventana del límite de intentos
for i in 1 2 3 4 5; do c=$(code -X POST $B/auth/login -H "$J" -d '{"email":"admin@x.cl","password":"x"}'); done
chk "login: intentos 1-5 permitidos (401)" 401 "$c"
chk "login: 6º intento en el minuto -> 429" 429 "$(code -X POST $B/auth/login -H "$J" -d '{"email":"admin@x.cl","password":"x"}')"
echo "== $ok pasan, $bad fallan"; [ $bad -eq 0 ]
