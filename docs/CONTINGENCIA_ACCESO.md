# Procedimientos de contingencia de acceso (REGISTERIA)

## Qué hace
Cada condominio define qué ocurre cuando el responsable de una vivienda no responde a una visita.
Todo está asociado a `condominio_id` (las reglas de un condominio nunca afectan a otro).

Flujo (guardia → `POST /acceso/guardia/solicitudes`):
1. Se identifica la vivienda y su responsable principal (contacto `PRINCIPAL` de la casa; si no hay, el primer residente activo con teléfono válido).
2. Si trae un QR de autorización anticipada válido **de esa vivienda**, queda `AUTORIZADA` (se consume el QR) y se informa al responsable.
3. Si no, se arma un **plan** según la configuración: WhatsApp → llamada → (si está activo) WhatsApp/llamada al segundo responsable.
4. Cada paso espera su tiempo (`espera_*_seg`). Un fallo de WhatsApp pasa de inmediato al paso siguiente.
5. Sin respuesta tras el último paso se aplica `accion_sin_respuesta`: `DENEGAR` (automático), `ESCALAR_ADMIN` (solo decide el administrador) o `EXCEPCION_GUARDIA` (solo guardias con permiso, con motivo).
6. `AUTORIZADA`/`EXCEPCION` habilitan `confirmar-ingreso`, que crea el registro de ingreso con el servicio existente (`RegistrosIngresosService.create`).

Reglas de seguridad implementadas: la falta de respuesta nunca autoriza; el plan nunca contiene un paso "autorizar"; el guardia no puede registrar ingresos sin autorización; cada decisión guarda actor, fecha/hora y motivo; la bitácora (`solicitud_acceso_eventos`) es inmutable (trigger); la regla vigente al crear la solicitud queda congelada (`config_snapshot`).

Si el administrador activa `exigir_autorizacion_previa`, `POST /registros-ingresos` rechaza (403) los tipos exigidos, salvo con un QR ya validado de ese condominio y sin uso previo. **Por defecto está desactivado**: nada cambia hasta que el administrador lo active.

## Endpoints
Administrador (`/acceso/admin`): `GET|PUT config`, `GET config/historial`, `GET|POST contactos`, `DELETE contactos/:id`, `GET solicitudes`, `GET solicitudes/excepciones`, `GET solicitudes/alertas`, `GET solicitudes/:id`, `POST solicitudes/:id/decision`.
Guardia (`/acceso/guardia`): `GET config`, `POST solicitudes`, `GET solicitudes/activas`, `GET solicitudes/:id`, `POST solicitudes/:id/{llamada,reenviar-whatsapp,denegar,cancelar,excepcion,confirmar-ingreso}`.
Webhook (`/acceso/webhook/whatsapp`): verificación `GET` y `POST` con firma HMAC.

## Migración
`1764000000014-ContingenciaAccesoPorCondominio`: solo agrega tablas y una columna con `DEFAULT` (`guardias.puede_autorizar_excepciones`). Rellena una fila de configuración por condominio existente con valores que no cambian el comportamiento actual. `down()` solo elimina lo que creó.

## WhatsApp (Meta Cloud API)
Variables: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, y para escribir fuera de la ventana de 24 h `WHATSAPP_TEMPLATE_SOLICITUD` + `WHATSAPP_TEMPLATE_LANG` (plantilla aprobada con 2 botones de respuesta rápida: el payload lo genera REGISTERIA). Configura el webhook de Meta hacia `https://TU-API/acceso/webhook/whatsapp`.
Sin estas variables el envío se registra como `FALLIDA` y el sistema continúa con la llamada: nunca autoriza.
Esta integración no se pudo probar contra Meta real; hay que validarla con tu cuenta.

## Pruebas
- `npm test`: incluye motor (puro), firma del webhook y exigencia en registros.
- Integración con PostgreSQL real y dos condominios (se omite sin BD):
  `REGISTERIA_TEST_DB=1 DB_HOST=… DB_USERNAME=… DB_PASSWORD=… DB_DATABASE=… DB_SSL=false npx jest src/modules/acceso/acceso.integration`
  (la BD debe estar migrada hasta la 014).

## Cambio 2026-12: WhatsApp solo avisa

Esta sección reemplaza lo anterior sobre respuestas por WhatsApp: ningún mensaje ni botón autoriza o
rechaza visitas. La autorización se obtiene por llamada del guardia, QR o decisión del administrador.
El plan de contacto tiene solo pasos de llamada; `usar_llamada` y `espera_whatsapp_seg` ya no se usan.
