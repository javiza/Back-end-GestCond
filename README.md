# Registeria · Backend

API multi-condominio para control de accesos (NestJS 11 + TypeORM + PostgreSQL).
Gestiona residentes, familiares, vehículos, guardias, turnos, rondas, trabajos,
autorizaciones por QR y registros de ingreso, con aislamiento por condominio.

## Requisitos

- Node.js 20+
- PostgreSQL 14+
- (Opcional) Kafka, si se activa `USE_KAFKA=true` (el backend solo publica eventos; los consume `spark/`)

## Puesta en marcha

```bash
cp .env.example .env      # completar valores; JWT_SECRET >= 32 caracteres (openssl rand -hex 48)
npm ci
npm run migration:run     # o dejar RUN_MIGRATIONS=true para que corran al iniciar
npm run seed:superadmin   # crea el super admin de plataforma
npm run start:dev
```

Nunca subas `.env` a git ni lo incluyas en zips.

## Scripts

| Script | Descripción |
| --- | --- |
| `npm run start:dev` | Desarrollo con recarga |
| `npm run build` / `start:prod` | Compilar y ejecutar `dist/` |
| `npm test` | Pruebas unitarias |
| `npm run test:e2e` | Pruebas e2e (`test/`) |
| `npm run lint` | Lint sin modificar archivos (`lint:fix` aplica correcciones) |
| `npm run migration:run` / `migration:revert` | Migraciones |
| `npm run migration:contract:run` | Migración "contract" (ejecutar al final, cuando todo lo demás esté migrado) |
| `npm run seed:usuarios` / `seed:superadmin` | Datos iniciales (requieren variables `SEED_*` / `SUPERADMIN_*`) |

## Estructura

```
src/
  modules/                 Un módulo por dominio (auth, usuarios, turnos, ronda, trabajos, autorizacion_qr, ...)
    <modulo>/              controller, service, module, entities/, dto/ y sus *.spec.ts
  database/
    migrations/            Migraciones expand (numeradas)
    migrations-contract/   Migraciones contract (se corren al final)
    helpers/               Utilidades para migraciones
    seeds/                 Datos iniciales (usuarios, superadmin)
    run-migrations.ts      Migraciones automáticas al arrancar
  kafka/                   Productor de eventos (topics en kafka/topics.ts)
  common/                  filters, health, tenant, validators, utils (zona horaria)
db-tests/                  Prueba de migraciones sobre una BD desechable (db-tests/run.sh)
scripts/                   Backup/restore, bootstrap local y scripts SQL (scripts/sql/)
docs/                      Documentación (contingencia de acceso)
test/                      Pruebas e2e
```

## Seguridad

- Cada petición se resuelve dentro del condominio del token; el `condominio_id` nunca viene del cliente.
- El JWT lleva `token_version`: al subirla, todas las sesiones se invalidan.
- `ValidationPipe` con `whitelist` y `forbidNonWhitelisted`: los campos no declarados se rechazan.
- Swagger solo se expone con `SWAGGER_ENABLED=true`.
- Los códigos QR los genera el servidor (aleatorios); un QR ya usado responde `409`.

## Pruebas de migraciones

```bash
npm run build
PGHOST=localhost PGUSER=postgres ./db-tests/run.sh   # usa una BD desechable, nunca producción
```

## Sesión en cookie `httpOnly`

El token de sesión ya no se entrega al JavaScript de la web: el servidor lo fija en la cookie `sentri_session`
(`httpOnly`, `Secure` en producción) y el navegador la envía solo. El front usa `withCredentials`.

- `POST /auth/login`, `/auth/registro-condominio`, `PATCH /cuenta` y `PUT /cuenta/password` fijan la cookie y responden con `expira_en` (ms epoch) en lugar de `access_token`.
- `POST /auth/logout` borra la cookie.
- Clientes nativos (Capacitor) envían `x-auth-mode: bearer`: reciben `access_token` en el cuerpo y lo usan como `Authorization: Bearer` (sin cookie).
- `JwtStrategy` y el handshake de WebSocket leen primero la cookie y, si no hay, el `Authorization: Bearer`.
- **CSRF:** una escritura (POST/PUT/PATCH/DELETE) que llega con la cookie y sin `Authorization` debe venir de un origen de `CORS_ORIGINS`; si no, 403.

Variables (documentadas en `.env.example`): `COOKIE_SECURE` (por defecto `true` si `NODE_ENV=production`), `COOKIE_SAMESITE` (`lax|strict|none`; por defecto `none` con Secure y `lax` sin él), `COOKIE_DOMAIN`. Al arrancar, el servidor imprime la configuración efectiva y avisa si es riesgosa (Secure apagado en producción, SameSite=None, orígenes http no locales).

App nativa: el token se guarda en el Keychain (iOS) / Keystore (Android) con `@aparajita/capacitor-secure-storage`, no en `localStorage`. Tras actualizar el front, ejecuta `npx cap sync` para instalar el plugin nativo.

**Importante en producción:** si el front y la API están en dominios distintos (p. ej. dos subdominios de `onrender.com`, que cuentan como sitios distintos), la cookie es de terceros y Safari/Brave pueden bloquearla. Lo recomendable es que ambos cuelguen de un mismo dominio propio (`app.midominio.cl` y `api.midominio.cl`) y fijar `COOKIE_SAMESITE=lax` y `COOKIE_DOMAIN=.midominio.cl`.
