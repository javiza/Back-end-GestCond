# Guía de despliegue y piloto

## 1. Secretos y configuración

- No subir `.env` a GitHub ni incluirlo en ZIP.
- Configurar `JWT_SECRET` (mínimo 32 caracteres), credenciales PostgreSQL, `TRUST_PROXY=1` en Render y las claves de servicios que realmente se utilicen.
- Configurar `CORS_ORIGINS` con el origen exacto del frontend publicado y los orígenes locales/nativos necesarios. Ejemplo actual del frontend Render: `https://control-accesos-ti1b.onrender.com`.
- `API_PUBLIC_URL` debe apuntar al backend público y `FRONT_URL` al frontend público.
- Revisar en logs la configuración de cookie `httpOnly`, `Secure` y `SameSite`.
- Mercado Pago, SMTP y WhatsApp deben probarse en modo de prueba primero; no activar cobros de producción hasta verificar webhooks/retornos e idempotencia.

## 2. Despliegue de esta versión

1. Respaldar PostgreSQL y confirmar que el respaldo se puede restaurar en una base separada.
2. Desplegar backend y revisar que las migraciones terminen sin errores.
3. Verificar `GET /api/v1/health` o la ruta de health configurada en el proyecto.
4. Probar preflight CORS desde el origen real del frontend:
   ```bash
   curl -i -X OPTIONS 'https://backend-control-acceso.onrender.com/auth/login' \
     -H 'Origin: https://control-accesos-ti1b.onrender.com' \
     -H 'Access-Control-Request-Method: POST' \
     -H 'Access-Control-Request-Headers: content-type'
   ```
   Debe responder con `Access-Control-Allow-Origin` exacto y `Access-Control-Allow-Credentials: true`.
5. Desplegar frontend y probar login web (cookie httpOnly) y login nativo (Bearer).
6. Iniciar sesión con el superadministrador y validar el panel `/super-admin`.

## 3. Pruebas funcionales obligatorias

- Crear un condominio de prueba y comprobar que sus usuarios, unidades, visitas, QR, archivos, sockets, notificaciones y reportes no pueden consultar datos de otro tenant.
- Probar administrador, guardia y locatario con cuentas separadas.
- Probar QR vigente, fuera de horario, vencido, usado, revocado y dos validaciones simultáneas. La confirmación de ingreso debe ser atómica y server-side.
- Probar contingencia de portería cuando se pierde Internet. El QR no debe aceptarse offline sin validación del servidor; aplicar el protocolo manual del condominio y reconciliar después.
- Probar cobros de Mercado Pago en modo de prueba: autorización, webhook, rechazo, cobro pendiente, cobro duplicado, cancelación, reactivación y reintentos.
- Probar recuperación de contraseña, revocación de sesiones y permisos de cada rol.
- Probar exportación y solicitudes de derechos de datos.

## 4. Datos personales y respaldos

La purga actual contempla eliminación de registros de ingreso antiguos, anonimización de datos de autorizaciones QR y anonimización de cuentas desactivadas, con plazos configurables por variables `RETENCION_*`. Esto no demuestra por sí solo que las copias de seguridad estén purgadas: define y documenta una retención de backups, cifrado, control de acceso y borrado por vencimiento. Antes de fijar plazos contractuales, revisa la normativa chilena aplicable y las obligaciones del condominio.

## 5. Piloto comercial

- Configurar un condominio piloto con unidades, portería, guardias y locatarios reales (con datos mínimos).
- Capacitar a guardias y administrador; entregar un protocolo de contingencia impreso.
- Medir errores de escaneo, tiempos de registro, disponibilidad y soporte durante al menos un ciclo operativo.
- Definir planes, límites, precio, contrato de servicio, tratamiento de datos, soporte, disponibilidad y política de retención antes de vender masivamente.

## 6. Validación técnica pendiente de esta entrega

No se pudo ejecutar `npm ci`, `npm run build`, Jest ni pruebas e2e en el entorno de preparación por timeout al descargar dependencias. Ejecutar localmente, desde cada carpeta:

```bash
npm ci
npm run lint
npm test -- --runInBand
npm run build
npm run test:e2e -- --runInBand
```

Para frontend:
```bash
npm ci
npm test -- --watch=false
npm run build
```
