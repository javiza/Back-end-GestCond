# Cobro de la suscripción (14 días gratis + $39.990/mes) con Mercado Pago

## Flujo
1. **Registro** (`POST /auth/registro-condominio`): crea la suscripción en `TRIAL` por 14 días.
2. **Autorización del pago**: `POST /suscripcion/pago/iniciar` devuelve la URL de Mercado Pago donde el cliente autoriza el cobro. Los datos de la tarjeta no pasan por este servidor.
3. **Avisos y verificación**: Mercado Pago notifica a `POST /suscripcion/mp/webhook`; `POST /suscripcion/verificar` consulta el estado en su API.
4. **Cron** (`SuscripcionCron`): sincroniza con Mercado Pago, pasa a `PAST_DUE` (periodo de gracia) si no llega el cobro y a `SUSPENDED` al terminar la gracia.
5. **Cancelación y baja**: se cancela la suscripción en Mercado Pago. Si no se puede, la baja del recinto no continúa.

Sin `MP_ACCESS_TOKEN` no se cobra ni se corta a nadie.

## Puesta en marcha
Variables en Render (ver `.env.example`): `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `API_PUBLIC_URL`, `FRONT_URL`.

## Pruebas
`npx jest src/modules/suscripcion`
