#!/usr/bin/env bash
# Cifra un respaldo y lo copia fuera del servidor.
# Uso: BACKUP_AGE_RECIPIENT='age1...' BACKUP_DEST='remoto:bucket/sentri' ./scripts/db-publish.sh X.dump
# BACKUP_AGE_RECIPIENT es la clave PÚBLICA: quien ejecuta esto no puede descifrar los respaldos.
# BACKUP_DEST es un destino de rclone. El día 1 de cada mes se guarda además una copia mensual.
set -euo pipefail
: "${BACKUP_AGE_RECIPIENT:?Define BACKUP_AGE_RECIPIENT (clave pública age1...)}"
: "${BACKUP_DEST:?Define BACKUP_DEST (destino rclone)}"
DUMP="${1:?Indica el archivo .dump}"
NAME="$(basename "$DUMP")"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT

age -r "$BACKUP_AGE_RECIPIENT" -o "$STAGE/$NAME.age" "$DUMP"
cp "$DUMP.counts" "$STAGE/$NAME.counts" # solo nombres de tablas y cantidades

FOLDERS=(diario)
[ "$(date -u +%d)" = "01" ] && FOLDERS+=(mensual)
for f in "${FOLDERS[@]}"; do
  rclone copy "$STAGE" "$BACKUP_DEST/$f"
  rclone check "$STAGE" "$BACKUP_DEST/$f" --one-way # confirma que llegó íntegro
  echo "Guardado en $f/: $NAME.age"
done
