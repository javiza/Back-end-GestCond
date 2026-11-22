#!/usr/bin/env bash
# Aislamiento entre condominios: turnos, rondas, trabajos, personal interno, empresas, analytics, auditoría y revalidación del JWT.
# BD desechable + backend real + 2 condominios. Requisitos: npm run build; PostgreSQL local.
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=... ./db-tests/integration-tenant-ops.sh
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?}"; : "${PGUSER:?}"; export PGPORT="${PGPORT:-5432}"
DB="sentri_tenantops_$$"; PORT=3056; B=localhost:$PORT; P="psql -v ON_ERROR_STOP=1 -q"
SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n=+/' | head -c 48)
LOG="$(mktemp)"
cleanup(){ [ -n "${SRV:-}" ] && kill $SRV 2>/dev/null; $P -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null 2>&1; rm -f "$LOG"; }
trap cleanup EXIT
$P -d postgres -c "CREATE DATABASE $DB" && node db-tests/sync_legacy.js "$DB" && $P -d "$DB" -f db-tests/legacy_extras.sql
export DB_HOST="$PGHOST" DB_PORT="$PGPORT" DB_USERNAME="$PGUSER" DB_PASSWORD="${PGPASSWORD:-}" DB_DATABASE="$DB" DB_SSL=false
npm run -s migration:run >/dev/null || { echo "FALLÓ la migración"; exit 1; }
H=$(node -e "console.log(require('bcryptjs').hashSync('Clave#2026a',10))")
$P -d "$DB" <<SQL
INSERT INTO condominios (nombre, slug) VALUES ('Condominio B','condominio-b');
INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES
 ('Admin1','11111111-1','a1@x.cl','$H','administrador'),('Guardia1','22222222-2','g1@x.cl','$H','guardia'),
 ('Admin2','33333333-3','a2@x.cl','$H','administrador'),('Guardia2','44444444-4','g2@x.cl','$H','guardia');
DELETE FROM usuario_condominio WHERE usuario_id IN (3,4);
INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal) VALUES (3,2,TRUE),(4,2,TRUE);
INSERT INTO guardias (nombre, rut, id_usuario, condominio_id) VALUES ('Guardia1','22222222-2',2,1),('Guardia2','44444444-4',4,2);
SQL
JWT_SECRET=$SECRET PORT=$PORT NODE_ENV=development USE_KAFKA=false CORS_ORIGINS=http://localhost:4200 node dist/main.js >"$LOG" 2>&1 & SRV=$!
for i in $(seq 1 40); do curl -s -o /dev/null localhost:$PORT/api && break; sleep 1; done
sign(){ node -e "console.log(require('jsonwebtoken').sign({sub:$1,email:'$2',rol:'$3',nombre:'x',condominio_id:$4,id_guardia:$5},'$SECRET',{expiresIn:'1h'}))"; }
A1=$(sign 1 a1@x.cl administrador 1 null); G1=$(sign 2 g1@x.cl guardia 1 1)
A2=$(sign 3 a2@x.cl administrador 2 null); G2=$(sign 4 g2@x.cl guardia 2 2)
ok=0; bad=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; ok=$((ok+1)); else echo "FAIL  $1 (esperado $2, obtuve $3)"; bad=$((bad+1)); fi; }
J='content-type: application/json'
# req TOKEN METHOD PATH [BODY] -> imprime código HTTP; cuerpo en /tmp/body_$$
req(){ local t=$1 m=$2 p=$3 d=${4:-}; if [ -n "$d" ]; then curl -s -o /tmp/body_$$ -w "%{http_code}" -X $m $B$p -H "Authorization: Bearer $t" -H "$J" -d "$d"; else curl -s -o /tmp/body_$$ -w "%{http_code}" -X $m $B$p -H "Authorization: Bearer $t"; fi; }
jid(){ python3 -c 'import json;print(json.load(open("/tmp/body_'$$'")).get("id"))'; }
jlen(){ python3 -c 'import json;print(len(json.load(open("/tmp/body_'$$'"))))'; }
sql(){ $P -d "$DB" -At -c "$1"; }

echo "== Condominio 1 crea sus datos"
chk "A1 crea empresa -> 201" 201 "$(req $A1 POST /empresas-contratistas '{"nombre_encargado":"Ana","nombre_empresa":"Emp Uno","rut":"76543210-9"}')"; E1=$(jid)
chk "empresa nace con condominio_id=1" 1 "$(sql "select condominio_id from empresas_contratistas where id=$E1")"
chk "A1 mismo RUT de empresa en cond 1 -> 409" 409 "$(req $A1 POST /empresas-contratistas '{"nombre_encargado":"Ana","nombre_empresa":"Dup","rut":"76543210-9"}')"
chk "A1 crea personal -> 201" 201 "$(req $A1 POST /personal-interno "{\"nombre\":\"Pedro\",\"rut\":\"12345678-5\",\"cargo\":\"Jardinero\",\"id_empresa_contratista\":$E1}")"; P1=$(jid)
chk "personal nace con condominio_id=1" 1 "$(sql "select condominio_id from personal_interno where id=$P1")"
chk "A1 mismo RUT de personal en cond 1 -> 409" 409 "$(req $A1 POST /personal-interno '{"nombre":"Otro","rut":"12345678-5","cargo":"X"}')"
chk "A1 crea trabajo -> 201" 201 "$(req $A1 POST /trabajos "{\"trabajo_realizado\":\"Poda de jardines\",\"id_personal_interno\":$P1}")"; T1=$(jid)
chk "trabajo nace con condominio_id=1" 1 "$(sql "select condominio_id from trabajos where id=$T1")"
chk "G1 inicia turno (intenta suplantar al guardia 2) -> 201" 201 "$(req $G1 POST /turnos '{"observacion_inicio":"Inicio","id_guardia":2}')"; TU1=$(jid)
chk "el turno es del guardia del token (1), no del enviado" 1 "$(sql "select id_guardia from turnos where id=$TU1")"
chk "turno nace con condominio_id=1" 1 "$(sql "select condominio_id from turnos where id=$TU1")"
chk "G1 crea ronda -> 201" 201 "$(req $G1 POST /rondas '{"observacion_ronda":"Sin novedades"}')"; R1=$(jid)
chk "ronda nace con condominio_id=1 y turno del guardia" "1|$TU1" "$(sql "select condominio_id||'|'||id_turno from rondas where id=$R1")"

echo "== Condominio 2 no ve ni toca lo de condominio 1"
chk "A2 lista empresas: vacío" 0 "$(req $A2 GET /empresas-contratistas >/dev/null; jlen)"
chk "A2 GET empresa de C1 -> 404" 404 "$(req $A2 GET /empresas-contratistas/$E1)"
chk "A2 PUT empresa de C1 -> 404" 404 "$(req $A2 PUT /empresas-contratistas/$E1 '{"nombre_empresa":"Hack"}')"
chk "A2 PATCH estado empresa de C1 -> 404" 404 "$(req $A2 PATCH /empresas-contratistas/$E1/estado/false)"
chk "A2 DELETE empresa de C1 -> 404" 404 "$(req $A2 DELETE /empresas-contratistas/$E1)"
chk "empresa de C1 intacta" "Emp Uno|true" "$(sql "select nombre_empresa||'|'||activa from empresas_contratistas where id=$E1")"
chk "A2 mismo RUT de empresa que C1 -> 201 (único por condominio)" 201 "$(req $A2 POST /empresas-contratistas '{"nombre_encargado":"Beto","nombre_empresa":"Emp Dos","rut":"76543210-9"}')"; E2=$(jid)
chk "A2 lista personal: vacío" 0 "$(req $A2 GET /personal-interno >/dev/null; jlen)"
chk "A2 GET personal de C1 -> 404" 404 "$(req $A2 GET /personal-interno/$P1)"
chk "A2 PUT personal de C1 -> 404" 404 "$(req $A2 PUT /personal-interno/$P1 '{"cargo":"Hack"}')"
chk "A2 PATCH activo personal de C1 -> 404" 404 "$(req $A2 PATCH /personal-interno/$P1/activo/false)"
chk "A2 DELETE personal de C1 -> 404" 404 "$(req $A2 DELETE /personal-interno/$P1)"
chk "A2 crea personal con empresa de C1 -> 404" 404 "$(req $A2 POST /personal-interno "{\"nombre\":\"Z\",\"rut\":\"98765432-1\",\"cargo\":\"X\",\"id_empresa_contratista\":$E1}")"
chk "A2 mismo RUT de personal que C1 -> 201 (único por condominio)" 201 "$(req $A2 POST /personal-interno "{\"nombre\":\"Pedro B\",\"rut\":\"12345678-5\",\"cargo\":\"Jardinero\",\"id_empresa_contratista\":$E2}")"; P2=$(jid)
chk "A2 mueve su personal a empresa de C1 -> 404" 404 "$(req $A2 PUT /personal-interno/$P2 "{\"id_empresa_contratista\":$E1}")"
chk "A2 lista trabajos: vacío" 0 "$(req $A2 GET /trabajos >/dev/null; jlen)"
chk "A2 GET trabajo de C1 -> 404" 404 "$(req $A2 GET /trabajos/$T1)"
chk "A2 PUT trabajo de C1 -> 404" 404 "$(req $A2 PUT /trabajos/$T1 '{"trabajo_realizado":"Hack"}')"
chk "A2 DELETE trabajo de C1 -> 404" 404 "$(req $A2 DELETE /trabajos/$T1)"
chk "A2 crea trabajo con personal de C1 -> 404" 404 "$(req $A2 POST /trabajos "{\"trabajo_realizado\":\"Intruso\",\"id_personal_interno\":$P1}")"
chk "A2 reasigna trabajo propio a personal de C1 -> 404" 404 "$(req $A2 POST /trabajos "{\"trabajo_realizado\":\"Mio\",\"id_personal_interno\":$P2}" >/dev/null; req $A2 PUT /trabajos/$(jid) "{\"id_personal_interno\":$P1}")"
chk "A2 lista turnos: vacío" 0 "$(req $A2 GET /turnos >/dev/null; jlen)"
chk "A2 GET turno de C1 -> 404" 404 "$(req $A2 GET /turnos/$TU1)"
chk "A2 cerrar turno de C1 -> 404" 404 "$(req $A2 PUT /turnos/$TU1/cerrar '{"observacion_termino":"Hack"}')"
chk "A2 PUT turno de C1 -> 404" 404 "$(req $A2 PUT /turnos/$TU1 '{"observacion_inicio":"Hack"}')"
chk "A2 DELETE turno de C1 -> 404" 404 "$(req $A2 DELETE /turnos/$TU1)"
chk "A2 crea turno con guardia de C1 -> 404" 404 "$(req $A2 POST /turnos '{"observacion_inicio":"x","id_guardia":1}')"
chk "A2 crea turno sin indicar guardia -> 400" 400 "$(req $A2 POST /turnos '{"observacion_inicio":"x"}')"
chk "turno de C1 intacto (abierto, sin cambios)" "Inicio|" "$(sql "select observacion_inicio||'|'||coalesce(observacion_termino,'') from turnos where id=$TU1")"
chk "G2 crea ronda sin turno propio abierto -> 400 (no usa el turno de C1)" 400 "$(req $G2 POST /rondas '{"observacion_ronda":"x"}')"
chk "G2 lista rondas: vacío" 0 "$(req $G2 GET /rondas >/dev/null; jlen)"
chk "G2 GET ronda de C1 -> 404" 404 "$(req $G2 GET /rondas/$R1)"
chk "G2 PUT ronda de C1 -> 404" 404 "$(req $G2 PUT /rondas/$R1 '{"observacion_ronda":"Hack"}')"
chk "A2 DELETE ronda de C1 -> 404" 404 "$(req $A2 DELETE /rondas/$R1)"
chk "ronda de C1 intacta" "Sin novedades" "$(sql "select observacion_ronda from rondas where id=$R1")"

echo "== Condominio 2 opera con normalidad"
chk "G2 inicia turno -> 201" 201 "$(req $G2 POST /turnos '{"observacion_inicio":"Inicio B"}')"; TU2=$(jid)
chk "turno de C2: condominio_id=2, guardia 2" "2|2" "$(sql "select condominio_id||'|'||id_guardia from turnos where id=$TU2")"
chk "G2 crea ronda -> 201 con turno de C2" 201 "$(req $G2 POST /rondas '{"observacion_ronda":"B ok"}')"; R2=$(jid)
chk "ronda de C2: condominio_id=2, turno propio" "2|$TU2" "$(sql "select condominio_id||'|'||id_turno from rondas where id=$R2")"
chk "G2 cierra su turno -> 200" 200 "$(req $G2 PUT /turnos/$TU2/cerrar '{"observacion_termino":"Fin B"}')"

echo "== Condominio 1 sigue operando"
chk "A1 lista empresas: 1" 1 "$(req $A1 GET /empresas-contratistas >/dev/null; jlen)"
chk "A1 lista personal: 1" 1 "$(req $A1 GET /personal-interno >/dev/null; jlen)"
chk "A1 lista trabajos: 1" 1 "$(req $A1 GET /trabajos >/dev/null; jlen)"
chk "A1 lista turnos: 1" 1 "$(req $A1 GET /turnos >/dev/null; jlen)"
chk "A1 lista rondas: 1" 1 "$(req $A1 GET /rondas >/dev/null; jlen)"
chk "A1 PATCH activo personal propio -> 200" 200 "$(req $A1 PATCH /personal-interno/$P1/activo/false)"
chk "A1 PATCH estado empresa propia -> 200" 200 "$(req $A1 PATCH /empresas-contratistas/$E1/estado/false)"
chk "G1 cierra su turno -> 200" 200 "$(req $G1 PUT /turnos/$TU1/cerrar '{"observacion_termino":"Fin"}')"
chk "A1 intenta mover empresa a C2 por el cuerpo (condominio_id) -> sigue en C1" 1 "$(req $A1 PUT /empresas-contratistas/$E1 '{"nombre_empresa":"Emp Uno b","condominio_id":2}' >/dev/null; sql "select condominio_id from empresas_contratistas where id=$E1")"
chk "A1 intenta mover trabajo a C2 por el cuerpo -> sigue en C1" 1 "$(req $A1 PUT /trabajos/$T1 '{"trabajo_realizado":"Poda b","condominio_id":2}' >/dev/null; sql "select condominio_id from trabajos where id=$T1")"
chk "A1 intenta mover personal a C2 por el cuerpo -> sigue en C1" 1 "$(req $A1 PUT /personal-interno/$P1 '{"cargo":"Jardinero b","condominio_id":2}' >/dev/null; sql "select condominio_id from personal_interno where id=$P1")"
echo "== Analytics: cada condominio ve solo lo suyo"
$P -d "$DB" <<SQL
INSERT INTO registros_ingreso (condominio_id, nombre, autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, id_guardia) VALUES
 (1,'V1','Residente','Casa 1','visita',now(),1),(1,'D1','Residente','Casa 2','delivery',now(),1),(2,'V2','Residente','Casa 9','visita',now(),2);
SQL
jsum(){ python3 -c 'import json;print(sum(int(r["total"]) for r in json.load(open("/tmp/body_'$$'"))))'; }
c=$(req $A1 POST /analytics/refrescar); chk "A1 refresca la vista -> 2xx" 1 "$([ "$c" = 200 ] || [ "$c" = 201 ] && echo 1 || echo 0)"
chk "refrescos seguidos no se repiten (enfriamiento)" 1 "$(req $A2 POST /analytics/refrescar >/dev/null; grep -c 'no hace falta repetirlo' /tmp/body_$$)"
chk "la vista tiene condominio_id" 1 "$(sql "select count(*) from information_schema.columns c join pg_class k on k.relname='hechos_ingresos' join pg_attribute a on a.attrelid=k.oid and a.attname='condominio_id'" | head -1 | awk '{print ($1>0)?1:0}')"
chk "A1 ingresos-por-tipo suma 2 (solo C1)" 2 "$(req $A1 GET /analytics/ingresos-por-tipo >/dev/null; jsum)"
chk "A2 ingresos-por-tipo suma 1 (solo C2)" 1 "$(req $A2 GET /analytics/ingresos-por-tipo >/dev/null; jsum)"
chk "A1 ingresos-por-hora suma 2" 2 "$(req $A1 GET /analytics/ingresos-por-hora >/dev/null; jsum)"
chk "A2 ingresos-por-hora suma 1" 1 "$(req $A2 GET /analytics/ingresos-por-hora >/dev/null; jsum)"
chk "A1 ingresos-diarios suma 2" 2 "$(req $A1 GET /analytics/ingresos-diarios >/dev/null; jsum)"
chk "A2 ingresos-diarios suma 1" 1 "$(req $A2 GET /analytics/ingresos-diarios >/dev/null; jsum)"
chk "A1 promedio-estadia -> 200" 200 "$(req $A1 GET /analytics/promedio-estadia)"
chk "A2 con filtro tipo_visita=delivery: 0 (el delivery es de C1)" 0 "$(req $A2 GET '/analytics/ingresos-por-tipo?tipo_visita=delivery' >/dev/null; jlen)"
chk "A1 con filtro tipo_visita=delivery: 1 fila" 1 "$(req $A1 GET '/analytics/ingresos-por-tipo?tipo_visita=delivery' >/dev/null; jlen)"
chk "guardia no accede a analytics -> 403" 403 "$(req $G1 GET /analytics/ingresos-por-tipo)"

echo "== Auditoría: el administrador solo ve su condominio (nunca NULL ni otros)"
solo(){ python3 -c 'import json;d=json.load(open("/tmp/body_'$$'"));print(len(d)>0 and all(r["condominio_id"]=='$1' for r in d))'; }
N1=$(sql "select count(*) from auditoria where condominio_id=1"); N2=$(sql "select count(*) from auditoria where condominio_id=2"); NN=$(sql "select count(*) from auditoria where condominio_id is null")
chk "hay eventos de plataforma (NULL) en la BD para la prueba" 1 "$([ "$NN" -gt 0 ] && echo 1 || echo 0)"
chk "A1 /auditoria -> 200 y todos los eventos son de C1" "200|True" "$(c=$(req $A1 GET /auditoria); echo "$c|$(solo 1)")"
chk "A1 ve exactamente los eventos de C1" "$N1" "$(req $A1 GET /auditoria >/dev/null; jlen)"
chk "A2 /auditoria: todos los eventos son de C2" "True" "$(req $A2 GET /auditoria >/dev/null; solo 2)"
chk "A2 ve exactamente los eventos de C2" "$N2" "$(req $A2 GET /auditoria >/dev/null; jlen)"
chk "A2 filtra por tabla dentro de su condominio" "True" "$(req $A2 GET '/auditoria?tabla=empresas' >/dev/null; solo 2)"
AID1=$(sql "select min(id) from auditoria where condominio_id=1"); AIDN=$(sql "select min(id) from auditoria where condominio_id is null")
chk "A1 GET evento de C1 -> 200" 200 "$(req $A1 GET /auditoria/$AID1)"
chk "A2 GET evento de C1 -> 404" 404 "$(req $A2 GET /auditoria/$AID1)"
chk "A1 GET evento de plataforma (NULL) -> 404" 404 "$(req $A1 GET /auditoria/$AIDN)"
chk "A2 GET evento de plataforma (NULL) -> 404" 404 "$(req $A2 GET /auditoria/$AIDN)"
chk "fecha inválida en el filtro -> 400" 400 "$(req $A1 GET '/auditoria?desde=xx&hasta=yy')"
chk "fecha inválida al limpiar -> 400" 400 "$(req $A1 DELETE /auditoria/limpiar/no-es-fecha)"
chk "A2 limpia auditoría -> 200" 200 "$(req $A2 DELETE /auditoria/limpiar/2100-01-01)"
chk "limpiar de A2 no tocó C1 ni plataforma" "$N1|$NN" "$(sql "select (select count(*) from auditoria where condominio_id=1)||'|'||(select count(*) from auditoria where condominio_id is null)")"
chk "limpiar de A2 sí borró lo de C2" 0 "$(sql "select count(*) from auditoria where condominio_id=2 and fecha < '2100-01-01' and tabla_afectada <> 'auditoria'")"
chk "guardia no accede a auditoría -> 403" 403 "$(req $G1 GET /auditoria)"

echo "== JWT: condominio y guardia del token se revalidan contra la BD"
chk "token válido de G1 -> 200" 200 "$(req $G1 GET /turnos)"
BAD1=$(sign 2 g1@x.cl guardia 2 1); chk "token de G1 que dice ser de C2 (no es miembro) -> 401" 401 "$(req $BAD1 GET /turnos)"
BAD2=$(sign 1 a1@x.cl administrador 2 null); chk "token de A1 que dice ser de C2 -> 401" 401 "$(req $BAD2 GET /empresas-contratistas)"
BAD3=$(sign 2 g1@x.cl guardia 1 2); chk "token de G1 con id_guardia ajeno (2) -> 401" 401 "$(req $BAD3 GET /turnos)"
sql "update usuario_condominio set activo=false where usuario_id=4" >/dev/null
chk "membresía desactivada: el token de G2 deja de valer -> 401" 401 "$(req $G2 GET /turnos)"
sql "update guardias set activo=false where id=1" >/dev/null
chk "guardia dado de baja: el token de G1 deja de valer -> 401" 401 "$(req $G1 GET /turnos)"
chk "A1 (no afectado) sigue con acceso -> 200" 200 "$(req $A1 GET /turnos)"
chk "sin errores 500 en el log del servidor" 0 "$(grep -c -E 'Internal Server Error| 500 ' "$LOG")"
echo "== $ok pasan, $bad fallan"; [ $bad -eq 0 ]
