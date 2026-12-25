import { Logger } from '@nestjs/common';

/**
 * Opciones del pool de `pg` pensadas para bases remotas (Render y similares), que cortan las
 * conexiones inactivas:
 *  - keepAlive: el sistema mantiene viva la conexión TCP con señales periódicas.
 *  - idleTimeoutMillis: la app cierra por su cuenta una conexión ociosa ANTES de que el servidor la corte.
 *  - connectionTimeoutMillis: si no logra conectar, falla en vez de quedar esperando.
 */
export const POOL_EXTRA = {
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  max: Number(process.env.DB_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
};

const log = new Logger('Postgres');

/** Errores de una conexión del pool: se registran en vez de tumbar el proceso. */
export const poolErrorHandler = (err: unknown): void => {
  log.warn(
    `Conexión con la base de datos interrumpida (se reabrirá sola): ${(err as Error)?.message ?? err}`,
  );
};

/** ¿Es una caída de conexión con la base de datos (y no un error de la aplicación)? */
export function esCaidaDeConexion(err: unknown): boolean {
  const e = err as { message?: string; code?: string } | undefined;
  return (
    /Connection terminated|terminating connection|ECONNRESET|ETIMEDOUT|EPIPE/i.test(
      e?.message ?? '',
    ) ||
    ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P01', '57P02', '57P03'].includes(
      e?.code ?? '',
    )
  );
}
