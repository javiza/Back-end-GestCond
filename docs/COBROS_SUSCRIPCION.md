# Cobro de la suscripción (14 días gratis + $39.990/mes) con Flow

## Flujo
1. **Registro** (`POST /auth/registro-condominio`, campo `modalidad`: `TRIAL` | `PAGAR_AHORA`). Crea la suscripción en `TRIAL` por 14 días.
2. **Tarjeta (obligatoria en ambos casos)**: el front lleva al administrador a `/suscripcion`; `POST /suscripcion/tarjeta/inscribir` devuelve la URL de Flow donde ingresa la tarjeta. Los datos de la tarjeta **nunca pasan por este servidor**; solo se guarda marca y últimos 4.
3. **Retorno** (`POST /suscripcion/flow/retorno`, público): se verifica el token contra la API de Flow.
   - `TRIAL`: queda gratis y el primer cobro se programa al fin de los 14 días.
   - `PAGAR_AHORA`: se cobra de inmediato y queda `ACTIVE`.
4. **Cron cada hora** (`SuscripcionCron`): cobra fines de prueba y renovaciones. Rechazo => `PAST_DUE` con 1 reintento diario; al 4.º rechazo => `SUSPENDED`.
5. **Sin tarjeta / prueba vencida / suspendida** => las peticiones del condominio responden **402** (`error`: `TARJETA_REQUERIDA`, `TRIAL_VENCIDO` o `SUSCRIPCION_INACTIVA`). Solo quedan libres `/suscripcion/*`, `/auth/me` y `/auth/verify`.

Condominios anteriores (ACTIVE sin periodo ni tarjeta) quedan **exentos**: no se bloquean ni se cobran.
Sin `FLOW_API_KEY`/`FLOW_SECRET_KEY` no se exige tarjeta ni se cobra (aviso en el log al arrancar).

## Puesta en marcha
1. Cuenta en Flow con el medio de pago **Cargo Automático** habilitado (en sandbox: `https://sandbox.flow.cl`).
2. Variables en Render (ver `.env.example`): `FLOW_API_KEY`, `FLOW_SECRET_KEY`, `FLOW_BASE_URL` (`https://www.flow.cl/api` en producción), `API_PUBLIC_URL`, `FRONT_URL`.
3. Desplegar: la migración `1764000000015` corre sola (aditiva) y deja el plan ESENCIAL en 39990 si no tenía precio.
4. Probar primero en sandbox: registro con prueba, registro con pago inmediato, tarjeta rechazada, y forzar fin de prueba (`UPDATE suscripciones SET proximo_intento_cobro = NOW() WHERE ...`) para ver el cobro.

## Pruebas
`npx jest src/modules/suscripcion` (lógica + firma Flow). Integración con Postgres real y Flow simulado:
`INTEGRATION_DB=1 DB_HOST=... DB_USERNAME=... DB_PASSWORD=... DB_DATABASE=... npx jest src/modules/suscripcion`
