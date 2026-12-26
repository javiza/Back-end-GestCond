# Registro de mejoras integrales

## Añadido

- Panel de plataforma para superadministrador: indicadores, listado de condominios, estado operativo, estado comercial, planes y precios.
- Endpoints protegidos por JWT y rol `super_admin`; se registra auditoría de cambios.
- Endpoint público de planes de registro alimentado desde PostgreSQL.
- Registro frontend consume el precio y días de prueba desde la API, evitando mantener un precio fijo en Angular.
- Página opcional de primeros pasos para orientar al administrador nuevo.
- CORS antes del middleware CSRF en el arranque.

## Ya existía en el código recibido y se conserva

- Módulos de residentes, locatarios, guardias, turnos, rondas, visitas, QR, comunidad, trabajos, vehículos, reportes, analytics, comunicaciones, suscripciones, cuenta y solicitudes de derechos.
- Separación multi-condominio, roles, cookies httpOnly para web, almacenamiento seguro nativo, limitación de intentos y migraciones.
- Contingencia de acceso por condominio y lógica de autorización QR de un solo uso.

## No se afirma como completado sin pruebas externas

- Aislamiento multi-tenant de absolutamente todos los endpoints, sockets, exportaciones y consultas.
- Compatibilidad real con lectores QR, cámaras y dispositivos de portería.
- Disponibilidad y recuperación ante caída de Render/PostgreSQL.
- Mercado Pago, SMTP y WhatsApp en cuentas de producción.
- Borrado de copias de seguridad según la política de retención.
- Cumplimiento legal integral o certificación de seguridad.
- Builds y suites de pruebas: deben ejecutarse con dependencias instaladas y servicios de prueba.

## Nota de integridad

La modificación es aditiva: no se eliminaron módulos o funcionalidades del frontend/backend. El `.env` con secretos del archivo recibido se excluyó del paquete de salida; se mantiene `.env.example` como plantilla segura.
