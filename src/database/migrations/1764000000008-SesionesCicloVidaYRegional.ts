import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Soporte de BD para lo que exige el plan maestro y aún no existía:
 *  - sesiones: refresh tokens por dispositivo (web/android/ios), con revocación individual.
 *  - password_resets: recuperación segura de contraseña (solo se guarda el HASH del token).
 *  - suscripcion_eventos: historial de cada cambio de estado comercial (suspender/reactivar...).
 *  - suscripciones.suspendida_en / retencion_hasta: una suscripción vencida NUNCA elimina datos;
 *    se conservan al menos hasta retencion_hasta.
 *  - solicitudes_titular: registro de derechos de los titulares (acceso, rectificación,
 *    supresión, oposición, portabilidad, bloqueo) para cumplir la Ley 21.719 de Chile.
 *  - condominios.moneda / locale: configuración regional (país y zona horaria ya existían).
 */
export class SesionesCicloVidaYRegional1764000000008
  implements MigrationInterface
{
  name = 'SesionesCicloVidaYRegional1764000000008';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS sesiones (
        id                 SERIAL PRIMARY KEY,
        usuario_id         INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        condominio_id      INT NULL REFERENCES condominios(id) ON DELETE CASCADE,
        refresh_token_hash VARCHAR(128) NOT NULL UNIQUE,
        plataforma         VARCHAR(10) NOT NULL DEFAULT 'web' CHECK (plataforma IN ('web','android','ios')),
        user_agent         VARCHAR(255),
        ip                 VARCHAR(64),
        creada_en          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ultimo_uso         TIMESTAMP,
        expira_en          TIMESTAMP NOT NULL,
        revocada_en        TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_sesiones_usuario_activas ON sesiones (usuario_id) WHERE revocada_en IS NULL`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones (expira_en)`,
    );

    await qr.query(`
      CREATE TABLE IF NOT EXISTS password_resets (
        id          SERIAL PRIMARY KEY,
        usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        token_hash  VARCHAR(128) NOT NULL UNIQUE,
        ip          VARCHAR(64),
        creado_en   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expira_en   TIMESTAMP NOT NULL,
        usado_en    TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_pwreset_usuario ON password_resets (usuario_id, creado_en DESC)`,
    );

    await qr.query(
      `ALTER TABLE suscripciones ADD COLUMN IF NOT EXISTS suspendida_en TIMESTAMP NULL`,
    );
    await qr.query(
      `ALTER TABLE suscripciones ADD COLUMN IF NOT EXISTS retencion_hasta TIMESTAMP NULL`,
    );
    await qr.query(`
      CREATE TABLE IF NOT EXISTS suscripcion_eventos (
        id               SERIAL PRIMARY KEY,
        suscripcion_id   INT NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
        condominio_id    INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        estado_anterior  VARCHAR(20),
        estado_nuevo     VARCHAR(20) NOT NULL
                         CHECK (estado_nuevo IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED','CANCELLED','EXPIRED')),
        motivo           VARCHAR(255),
        actor_usuario_id INT NULL REFERENCES usuarios(id) ON DELETE SET NULL,
        creado_en        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_susc_eventos ON suscripcion_eventos (suscripcion_id, creado_en DESC)`,
    );
    // historial inicial: estado actual de cada suscripción existente
    await qr.query(`
      INSERT INTO suscripcion_eventos (suscripcion_id, condominio_id, estado_anterior, estado_nuevo, motivo)
      SELECT s.id, s.condominio_id, NULL, s.estado, 'Migración inicial'
        FROM suscripciones s
       WHERE NOT EXISTS (SELECT 1 FROM suscripcion_eventos e WHERE e.suscripcion_id = s.id)`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitudes_titular (
        id               SERIAL PRIMARY KEY,
        condominio_id    INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        tipo             VARCHAR(20) NOT NULL
                         CHECK (tipo IN ('ACCESO','RECTIFICACION','SUPRESION','OPOSICION','PORTABILIDAD','BLOQUEO')),
        estado           VARCHAR(20) NOT NULL DEFAULT 'RECIBIDA'
                         CHECK (estado IN ('RECIBIDA','EN_PROCESO','RESUELTA','RECHAZADA')),
        titular_rut      VARCHAR(20) NOT NULL,
        titular_nombre   VARCHAR(150),
        titular_email    VARCHAR(100),
        detalle          TEXT,
        resolucion       TEXT,
        fecha_recepcion  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fecha_limite     TIMESTAMP,
        fecha_resolucion TIMESTAMP,
        atendida_por     INT NULL REFERENCES usuarios(id) ON DELETE SET NULL
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_cond ON solicitudes_titular (condominio_id, estado, fecha_recepcion DESC)`,
    );

    await qr.query(
      `ALTER TABLE condominios ADD COLUMN IF NOT EXISTS moneda CHAR(3) NOT NULL DEFAULT 'CLP'`,
    );
    await qr.query(
      `ALTER TABLE condominios ADD COLUMN IF NOT EXISTS locale VARCHAR(10) NOT NULL DEFAULT 'es-CL'`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`ALTER TABLE condominios DROP COLUMN IF EXISTS locale`);
    await qr.query(`ALTER TABLE condominios DROP COLUMN IF EXISTS moneda`);
    await qr.query(`DROP TABLE IF EXISTS solicitudes_titular`);
    await qr.query(`DROP TABLE IF EXISTS suscripcion_eventos`);
    await qr.query(
      `ALTER TABLE suscripciones DROP COLUMN IF EXISTS retencion_hasta`,
    );
    await qr.query(
      `ALTER TABLE suscripciones DROP COLUMN IF EXISTS suspendida_en`,
    );
    await qr.query(`DROP TABLE IF EXISTS password_resets`);
    await qr.query(`DROP TABLE IF EXISTS sesiones`);
  }
}
