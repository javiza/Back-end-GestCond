# Respaldos de la base de datos (REGISTERIA)

Cada noche, GitHub Actions (`.github/workflows/respaldo-bd.yml`):

1. Vuelca la base completa.
2. La restaura en una base desechable y compara filas de todas las tablas y cantidad de objetos.
3. Solo si coincide, la cifra y la sube a un almacenamiento externo a Render.
4. Avisa a un monitor. Si el aviso no llega, el monitor envía una alerta.

Mientras no completes la configuración de abajo, **no hay respaldos automáticos**.

## Configuración (una sola vez)

### 1. Render
- La base debe estar en un plan de pago: las gratuitas no tienen respaldos y vencen a los 30 días.
- Anota la versión de PostgreSQL y copia la *External Database URL*.
- En *Access Control*, la base debe aceptar conexiones desde GitHub Actions (sus IP cambian).
  Si la restringes por IP, este flujo no podrá conectarse.

### 2. Clave de cifrado (en tu computador, no en el servidor)
```bash
age-keygen -o registeria-respaldos.key     # muestra la clave pública: age1...
```
Guarda el archivo `.key` en un gestor de contraseñas **y** en una segunda copia fuera de línea.
**Si se pierde, los respaldos no se pueden abrir.** No lo subas a GitHub.

### 3. Almacenamiento externo
Crea un bucket **privado** compatible con S3 (Cloudflare R2, Backblaze B2, AWS S3...) y una
credencial limitada a ese bucket. Agrega reglas de ciclo de vida (propuesta, ajústala):
`sentri/diario/` borrar a los 30 días; `sentri/mensual/` borrar a los 365 días.
Si el proveedor ofrece bloqueo de objetos (*object lock*), actívalo: impide borrar respaldos
aunque roben la credencial.

### 4. Monitor
En un servicio de *heartbeat* (por ejemplo healthchecks.io) crea un chequeo diario con unas
horas de gracia (GitHub a veces atrasa las tareas programadas) y copia su URL.

### 5. GitHub (repositorio **privado** del backend → Settings → Secrets and variables → Actions)

| Tipo | Nombre | Valor |
| --- | --- | --- |
| Secret | `BACKUP_DATABASE_URL` | External Database URL de Render |
| Secret | `BACKUP_S3_ACCESS_KEY_ID` | credencial del bucket |
| Secret | `BACKUP_S3_SECRET_ACCESS_KEY` | credencial del bucket |
| Secret | `BACKUP_HEARTBEAT_URL` | URL del monitor |
| Variable | `PG_MAJOR` | versión mayor de PostgreSQL, p. ej. `16` (si falta se usa 18) |
| Variable | `BACKUP_AGE_RECIPIENT` | clave pública `age1...` |
| Variable | `BACKUP_BUCKET` | nombre del bucket |
| Variable | `BACKUP_S3_ENDPOINT` | URL S3 del proveedor |

El flujo debe estar en la rama principal. Luego: **Actions → Respaldo de base de datos → Run
workflow**, y confirma que termina en verde y que el archivo aparece en el bucket.

## Guardar aparte: las claves de la aplicación
El respaldo no incluye las variables de Render. Guarda en tu gestor de contraseñas
`COMMS_ENCRYPTION_KEY` y `JWT_SECRET`. Las credenciales de comunicaciones están cifradas en la
base con `COMMS_ENCRYPTION_KEY` (o `JWT_SECRET` si no existe): sin esa clave no se recuperan.

## Restaurar (simulacro o emergencia)

Hazlo al menos una vez antes de salir y después cada 3 meses: es lo único que prueba que la
clave privada y los archivos del bucket sirven.

1. Descarga del bucket el `.dump.age` y su `.dump.counts` a una misma carpeta.
2. Descifra: `age -d -i registeria-respaldos.key -o sentri_X.dump sentri_X.dump.age`
3. Crea una base **nueva y vacía** de la misma versión.
4. `TARGET_URL='postgres://...' ./scripts/db-restore.sh ruta/sentri_X.dump`
   Debe terminar en «Restauración verificada».
5. Apunta una instancia de prueba del backend a esa base (variables `DB_*` y las mismas claves),
   revisa `/healthz`, inicia sesión y mira datos recientes. En una emergencia, cambia las `DB_*`
   del servicio en Render a la base nueva.
6. Borra el `.dump` descifrado y, si era simulacro, la base de prueba.

| Fecha del simulacro | Respaldo usado | Quién | Resultado |
| --- | --- | --- | --- |
| | | | |

## Qué se pierde en el peor caso
Con respaldo diario, hasta 24 horas de registros. La recuperación a un momento exacto
(*point-in-time*) de los planes de pago de Render cubre errores recientes; este respaldo externo
cubre además la pérdida de la base o de la cuenta de Render. Conviene tener ambos.
