# Mejoras REGISTERIA incorporadas en esta entrega

## Seguridad y sesión
- `POST /auth/logout` verifica la firma del JWT recibido (cookie o Bearer) y aumenta `usuarios.token_version`, revocando los JWT anteriores del usuario. Un token inválido no puede revocar otra cuenta.
- El frontend llama al logout del servidor antes de limpiar el token local, tanto en web como en Capacitor.
- El interceptor no vuelve a disparar logout cuando el propio endpoint de logout responde 401.
- El frontend consulta `/auth/me` al inicializar una sesión guardada; el contenido de `localStorage` se trata solo como caché de interfaz, no como autoridad.
- `RoleGuard` maneja rutas sin metadatos de roles.
- `ThrottlerGuard` se aplica globalmente; los límites específicos declarados con `@Throttle` se mantienen. `/healthz` queda excluido para los health checks del proveedor.

## Módulo operativo nuevo
La migración `1765000000001-ComunidadOperativa` crea tablas tenant-scoped `comunidad_items` y `notificaciones`.

API protegida:
- `POST /comunidad/:tipo`
- `GET /comunidad/:tipo`
- `PATCH /comunidad/:id/estado`
- `GET /comunidad/notificaciones/mias`
- `PATCH /comunidad/notificaciones/:id/leida`

Tipos admitidos: `ENCOMIENDA`, `INCIDENTE`, `RESERVA`, `MANTENCION`, `EMERGENCIA`.

Controles incluidos:
- Todas las consultas filtran por `condominio_id` del JWT validado.
- Residentes solo consultan registros propios o dirigidos a ellos.
- Solo guardias/administración registran encomiendas y emergencias.
- Solo guardias/administración pueden cambiar estados operativos; un residente puede cancelar su propia reserva.
- Las reservas comprueban solapamientos por recurso y condominio.
- Las encomiendas pueden resolver al responsable con sesión activa a partir de la dirección exacta de la vivienda y generan una notificación interna.
- Las emergencias generan notificaciones internas para usuarios activos del condominio.

## Pendiente por credenciales o infraestructura
- Push nativo FCM/APNs: requiere proyectos Firebase/Apple, certificados, permisos y configuración de build. Esta entrega deja notificaciones persistentes en la API, no afirma enviar push del sistema operativo.
- WhatsApp/SMS/email para emergencias: requiere proveedor, plantillas aprobadas y credenciales; no se simula envío.
- Modo offline de escritura: no se almacena información sensible de residentes en localStorage. Requiere estrategia segura de almacenamiento cifrado, sincronización idempotente y reglas para autorizaciones vencidas.
- Reservas con cobro, cámaras, lectores físicos, QR de encomiendas y marca blanca: requieren reglas comerciales, hardware o servicios externos; no quedan activados solo por este código.

## Validación
Ejecutar en backend: `npm ci`, `npm run build`, `npm test -- --runInBand`, `npm run test:e2e`.
Ejecutar en frontend: `npm ci`, `npm run build`, `npm test -- --watch=false`.
La migración corre con el mecanismo normal de arranque del backend. Antes de producción, hacer respaldo de PostgreSQL y validar primero en staging.
