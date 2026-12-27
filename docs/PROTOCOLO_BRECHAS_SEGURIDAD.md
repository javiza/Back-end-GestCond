# Protocolo de respuesta a brechas de seguridad de datos personales

Base: Ley 19.628 (vigente) y Ley 21.719 (rige desde el 15-oct-2027, Ley 21.855). Revisar con un abogado antes de darlo por definitivo.

Una **brecha** es cualquier acceso, pérdida, alteración, divulgación o destrucción no autorizada o accidental de datos personales (p. ej. filtración de la BD o del `.env`, cuenta de administrador comprometida, respaldo expuesto, mensaje de WhatsApp enviado a quien no correspondía).

## 1. Detectar y contener (primeras horas)
1. Anotar fecha/hora de detección y quién la detectó.
2. Contener: rotar `JWT_SECRET`, `COMMS_ENCRYPTION_KEY`, contraseña de la BD y tokens (WhatsApp, Mercado Pago, SMTP) según corresponda; incrementar `token_version` de los usuarios afectados (cierra sesiones); bloquear el acceso comprometido.
3. Preservar evidencia: logs de Render, tabla `auditoria`, `sesiones` (IP/navegador).

## 2. Evaluar
- ¿Qué datos (RUT, nombres, teléfonos, patentes, ubicación de guardias)? ¿De cuántas personas y de qué condominios?
- ¿Hay datos de menores (familiares) o de alto riesgo? ¿Se pueden usar para suplantación o dañar a las personas?
- Registrar la evaluación y la decisión de notificar o no (con su fundamento).

## 3. Notificar
- **Condominios afectados (responsables):** REGISTERIA actúa como encargado de los datos de residentes, visitas y guardias: avisar a la administración sin demora indebida, con la descripción, datos afectados, medidas tomadas y contacto.
- **Agencia de Protección de Datos Personales:** cuando la brecha afecte la seguridad de los datos y suponga riesgo para los titulares, comunicarla por los medios y plazos que fije la Agencia (la ley exige hacerlo sin dilación indebida; confirmar el plazo vigente al momento del hecho).
- **Titulares:** cuando haya riesgo alto (datos sensibles, de menores, económicos), informarles en lenguaje claro: qué pasó, qué datos, qué hacer y a quién escribir.

## 4. Cerrar
Corregir la causa, documentar lecciones aprendidas y actualizar este protocolo. Conservar el registro del incidente (no se purga).

## Registro de incidentes (copiar por cada caso)
| Fecha detección | Descripción | Datos / personas | Condominios | Medidas | Notificado a (fecha) | Responsable |
|---|---|---|---|---|---|---|
