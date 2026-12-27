# Registro de actividades de tratamiento de datos personales (REGISTERIA)

Documento interno de responsabilidad proactiva. Mantenerlo actualizado ante cada cambio de funcionalidad.

| Tratamiento | Datos | Titulares | Finalidad | Base de licitud | Rol de REGISTERIA | Conservación |
|---|---|---|---|---|---|---|
| Cuentas y sesiones | nombre, RUT, correo, hash de contraseña, IP y navegador | administradores, residentes, guardias | autenticación y seguridad | contrato | responsable | cuenta: hasta baja + 24 meses (anonimiza); sesiones: 6 meses |
| Fichas de residentes, familiares, guardias, personal | nombre, RUT, teléfono, correo, vivienda/cargo | personas del condominio (familiares pueden ser menores) | gestión del condominio | contrato / interés legítimo de la administración | encargado | mientras esté activo el condominio |
| Vehículos | patente, datos del vehículo | residentes, familiares | control de acceso | interés legítimo | encargado | idem |
| Visitas e ingresos | nombre, RUT, patente, hora, acompañantes | visitas, proveedores | seguridad y control de acceso | interés legítimo (informar en portería) | encargado | 12 meses |
| Autorizaciones QR y solicitudes de acceso | nombre, RUT, patente | visitas | autorizar ingresos | interés legítimo | encargado | 12 meses (se anonimiza) |
| Ubicación de guardias (GPS) | coordenadas | guardias | seguridad en ronda, solo si el guardia comparte | consentimiento / contrato laboral | encargado | 24 horas |
| Comunicaciones (correo, WhatsApp) | contacto, contenido | residentes, visitas | avisos y autorizaciones | contrato / interés legítimo | encargado | 12 meses |
| Suscripción y cobro | datos del condominio y administrador (la tarjeta se ingresa en Mercado Pago) | administradores | cobro | contrato | responsable | plazo tributario |
| Solicitudes de derechos | identidad y detalle de la solicitud | cualquier titular | atender derechos | obligación legal | responsable / encargado | se conservan como evidencia |

## Encargados y transferencias
| Proveedor | Servicio | País | Salvaguarda a documentar |
|---|---|---|---|
| Render | hosting y base de datos | EE. UU. (verificar región contratada) | contrato de encargo (DPA) + cláusulas tipo |
| Meta (WhatsApp Cloud API) | mensajería | EE. UU. | términos de datos de Meta + plantilla aprobada |
| Mercado Pago | cobro | por confirmar | contrato |
| Proveedor SMTP | correo | según proveedor | DPA |
| Almacenamiento de respaldos (cifrados con age) | respaldos | según proveedor | DPA + cifrado antes de subir |

## Pendientes legales (requieren decisión humana / abogado)
- Contrato de encargo de tratamiento entre cada condominio (responsable) y REGISTERIA (encargado).
- Evaluar si corresponde designar delegado de protección de datos o adoptar un modelo de prevención de infracciones (voluntarios en la ley, pero atenúan sanciones).
- Aviso visible de tratamiento en la portería de cada condominio.
