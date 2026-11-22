/**
 * Obliga a definir JWT_SECRET. Sin valor por defecto: si falta o es demasiado corto
 * la aplicación no arranca, para que nunca se firmen tokens con un secreto conocido.
 */
export function requireJwtSecret(value: string | undefined): string {
  if (!value || value.length < 32) {
    throw new Error(
      'JWT_SECRET no definido o demasiado corto (mínimo 32 caracteres). ' +
        'Genera uno con: openssl rand -hex 48',
    );
  }
  return value;
}
