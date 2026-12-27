import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { join } from 'path';
import dataSource from '../data-source';
import { BASELINE_EXTRAS_SQL } from './baseline-extras';
import { esCaidaDeConexion } from './pg-conexion';

/** Clave del candado de PostgreSQL que serializa las migraciones entre instancias. */
const MIGRATION_LOCK_KEY = 727274;

const HOSTS_LOCALES = new Set([
  '',
  'localhost',
  '127.0.0.1',
  '::1',
  'host.docker.internal',
]);

/**
 * En desarrollo no se migra sola una base remota: `npm run start:dev` con las credenciales
 * del servidor en .env cambiaría su esquema. Para hacerlo a propósito: ALLOW_REMOTE_MIGRATIONS=true.
 */
export function migracionRemotaBloqueada(env: NodeJS.ProcessEnv): boolean {
  return (
    env.NODE_ENV === 'development' &&
    !HOSTS_LOCALES.has((env.DB_HOST ?? '').trim().toLowerCase()) &&
    (env.ALLOW_REMOTE_MIGRATIONS ?? '').toLowerCase() !== 'true'
  );
}

/**
 * Ejecuta las migraciones pendientes ANTES de que la aplicación abra el puerto.
 *
 *  - Controlado por RUN_MIGRATIONS (por defecto 'true'; 'false' la desactiva).
 *  - Usa un candado de aviso (pg_advisory_lock): si hay varias instancias arrancando a la vez
 *    (escalado, despliegues superpuestos) solo una migra y las demás esperan y luego ven que no
 *    queda nada pendiente.
 *  - Cada migración corre en su propia transacción (las del tipo ALTER TYPE no la usan).
 *  - Si falla, lanza el error: la aplicación NO arranca y el despliegue se considera fallido
 *    (en Render, el servicio anterior sigue atendiendo).
 *  - Solo corre las migraciones normales. La fase "contract" (quitar DEFAULT transitorios) es
 *    siempre manual: npm run migration:contract:run.
 */
export async function runPendingMigrations(): Promise<void> {
  const log = new Logger('Migraciones');
  const INTENTOS = 4;
  for (let intento = 1; ; intento++) {
    try {
      return await ejecutarMigraciones(log);
    } catch (e) {
      // Una base remota puede cortar la conexión (o estar despertando): se reintenta antes de rendirse.
      // Es seguro repetir: el candado se libera solo al caer la conexión y las migraciones ya aplicadas no se repiten.
      if (!esCaidaDeConexion(e) || intento >= INTENTOS) throw e;
      log.warn(
        `Conexión con la base interrumpida durante las migraciones (intento ${intento}/${INTENTOS}); reintentando en 3 s...`,
      );
      if (dataSource.isInitialized)
        await dataSource.destroy().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function ejecutarMigraciones(log: Logger): Promise<void> {
  if ((process.env.RUN_MIGRATIONS ?? 'true').toLowerCase() === 'false') {
    log.warn('RUN_MIGRATIONS=false: no se ejecutan migraciones automáticas.');
    return;
  }

  if (migracionRemotaBloqueada(process.env)) {
    log.warn(
      `NODE_ENV=development con una base remota: no se migra automáticamente. ` +
        'Usa una base local o define ALLOW_REMOTE_MIGRATIONS=true.',
    );
    return;
  }

  await dataSource.initialize();
  const lockRunner = dataSource.createQueryRunner();
  await lockRunner.connect();
  // Esta conexión queda reservada (con el candado) mientras corren las migraciones. Un cliente
  // reservado sin escucha de errores tumba el proceso si el servidor la corta; así solo se avisa
  // (si se pierde, PostgreSQL libera el candado por sí solo).
  (lockRunner as any).databaseConnection?.on?.('error', (e: Error) =>
    log.warn(
      `La conexión del candado de migraciones se interrumpió: ${e.message}`,
    ),
  );
  try {
    const t = await lockRunner.query(
      `SELECT to_regclass('public.usuarios') AS t`,
    );
    const vacia = !t[0].t;
    const permitirBootstrap =
      (
        process.env.BOOTSTRAP_EMPTY_DB ??
        (process.env.NODE_ENV === 'production' ? 'false' : 'true')
      ).toLowerCase() === 'true';
    if (vacia && !permitirBootstrap) {
      throw new Error(
        'La base de datos está vacía (no existe la tabla usuarios). Restaura primero el respaldo ' +
          'de REGISTERIA (scripts/db-restore.sh). Para inicializar una instalación NUEVA sin datos ' +
          'define BOOTSTRAP_EMPTY_DB=true (en producción está desactivado a propósito).',
      );
    }

    // el candado debe mantenerse en UNA conexión: se usa lockRunner para tomarlo y liberarlo
    await lockRunner.query(`SELECT pg_advisory_lock($1)`, [MIGRATION_LOCK_KEY]);
    try {
      if (vacia) {
        // reconfirmar dentro del candado (otra instancia pudo inicializarla mientras esperábamos)
        const aun = await lockRunner.query(
          `SELECT to_regclass('public.usuarios') AS t`,
        );
        if (!aun[0].t) await inicializarBdVacia(dataSource, log);
      }
      const pendientes = await dataSource.showMigrations();
      if (!pendientes) {
        log.log('Base de datos al día: no hay migraciones pendientes.');
        return;
      }
      log.log('Hay migraciones pendientes; ejecutando...');
      const ejecutadas = await dataSource.runMigrations({
        transaction: 'each',
      });
      for (const m of ejecutadas) log.log(`✔ ${m.name}`);
      log.log(`Migraciones completadas (${ejecutadas.length}).`);
    } finally {
      // Si la conexión ya se cayó, el candado se liberó solo: no es motivo para fallar.
      await lockRunner
        .query(`SELECT pg_advisory_unlock($1)`, [MIGRATION_LOCK_KEY])
        .catch((e: Error) =>
          log.warn(`No se pudo liberar el candado (ya liberado): ${e.message}`),
        );
    }
  } finally {
    await lockRunner.release().catch(() => undefined);
    await dataSource.destroy();
  }
  await crearAdminInicial(log);
}

/**
 * BD completamente vacía (instalación nueva / desarrollo): crea el esquema base desde las
 * entidades (equivalente al esquema original), los objetos de auditoría/analytics, y luego las
 * migraciones multi-tenant crean el condominio inicial. Nunca se ejecuta si ya existe la tabla
 * usuarios, y nunca sobre una BD con datos.
 */
async function inicializarBdVacia(
  principal: DataSource,
  log: Logger,
): Promise<void> {
  log.warn('BD vacía: creando esquema base (instalación nueva)...');
  const base = new DataSource({
    ...(principal.options as any),
    migrations: [],
    entities: [join(__dirname, '../modules/**/*.entity.{ts,js}')],
    synchronize: true,
  });
  await base.initialize();
  await base.destroy();
  await principal.query(BASELINE_EXTRAS_SQL);
  log.log('Esquema base creado.');
}

/** Si se definen INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD y no hay usuarios, crea el primer administrador. */
async function crearAdminInicial(log: Logger): Promise<void> {
  const email = process.env.INITIAL_ADMIN_EMAIL?.toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!email || !password) return;
  await dataSource.initialize();
  try {
    const n = await dataSource.query(`SELECT count(*)::int AS n FROM usuarios`);
    if (n[0].n > 0) return;
    const rut = process.env.INITIAL_ADMIN_RUT || '11111111-1';
    const nombre = process.env.INITIAL_ADMIN_NAME || 'Administrador';
    const hash = await bcrypt.hash(password, 10);
    await dataSource.query(
      `INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES ($1,$2,$3,$4,'administrador')`,
      [nombre, rut, email, hash],
    );
    log.log(`Administrador inicial creado: ${email}`);
  } catch (e: any) {
    // otra instancia que arrancó a la vez ya lo creó (violación de unicidad): no es un error
    if (e?.code !== '23505') throw e;
  } finally {
    await dataSource.destroy();
  }
}
