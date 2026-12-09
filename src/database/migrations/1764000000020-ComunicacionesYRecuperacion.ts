import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA: solo crea tablas nuevas.
 *  - password_reset_codes: códigos de verificación para recuperar la contraseña (solo su hash).
 *  - condominio_comunicaciones: servidor de correo (SMTP/IMAP) y WhatsApp de cada condominio.
 *    Las contraseñas y tokens se guardan cifrados (columnas *_enc).
 *  - comunicacion_mensajes: bandeja de correos y mensajes de WhatsApp recibidos y enviados.
 */
export class ComunicacionesYRecuperacion1764000000020
  implements MigrationInterface
{
  name = 'ComunicacionesYRecuperacion1764000000020';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS password_reset_codes (
        id            SERIAL PRIMARY KEY,
        usuario_id    INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        codigo_hash   VARCHAR(64) NOT NULL,
        email         VARCHAR(100) NOT NULL,
        token_version INT NOT NULL,
        intentos      INT NOT NULL DEFAULT 0,
        creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
        expira_en     TIMESTAMPTZ NOT NULL,
        usado_en      TIMESTAMPTZ
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_reset_usuario ON password_reset_codes (usuario_id, creado_en DESC)`,
    );

    await qr.query(`
      CREATE TABLE IF NOT EXISTS condominio_comunicaciones (
        condominio_id          INT PRIMARY KEY REFERENCES condominios(id) ON DELETE CASCADE,
        email_activo           BOOLEAN NOT NULL DEFAULT FALSE,
        smtp_host              VARCHAR(255),
        smtp_puerto            INT NOT NULL DEFAULT 587,
        smtp_seguridad         VARCHAR(10) NOT NULL DEFAULT 'STARTTLS'
                               CHECK (smtp_seguridad IN ('SSL','STARTTLS','NINGUNA')),
        smtp_usuario           VARCHAR(255),
        smtp_password_enc      TEXT,
        remitente_nombre       VARCHAR(100),
        remitente_email        VARCHAR(255),
        responder_a            VARCHAR(255),
        firma                  VARCHAR(1000),
        imap_activo            BOOLEAN NOT NULL DEFAULT FALSE,
        imap_host              VARCHAR(255),
        imap_puerto            INT NOT NULL DEFAULT 993,
        imap_seguridad         VARCHAR(10) NOT NULL DEFAULT 'SSL'
                               CHECK (imap_seguridad IN ('SSL','STARTTLS','NINGUNA')),
        imap_usuario           VARCHAR(255),
        imap_password_enc      TEXT,
        imap_carpeta           VARCHAR(120) NOT NULL DEFAULT 'INBOX',
        imap_uidvalidity       VARCHAR(32),
        imap_ultimo_uid        BIGINT NOT NULL DEFAULT 0,
        imap_ultima_sync       TIMESTAMPTZ,
        imap_ultimo_error      VARCHAR(500),
        wa_activo              BOOLEAN NOT NULL DEFAULT FALSE,
        wa_phone_number_id     VARCHAR(32),
        wa_business_account_id VARCHAR(32),
        wa_numero_visible      VARCHAR(32),
        wa_token_enc           TEXT,
        wa_app_secret_enc      TEXT,
        wa_verify_token_enc    TEXT,
        wa_plantilla           VARCHAR(120),
        wa_plantilla_idioma    VARCHAR(10) NOT NULL DEFAULT 'es',
        actualizado_por        INT REFERENCES usuarios(id) ON DELETE SET NULL,
        actualizado_en         TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // Un número de WhatsApp activo pertenece a un solo condominio
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_comunicaciones_wa_numero
        ON condominio_comunicaciones (wa_phone_number_id) WHERE wa_activo`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS comunicacion_mensajes (
        id                  SERIAL PRIMARY KEY,
        condominio_id       INT NOT NULL REFERENCES condominios(id) ON DELETE CASCADE,
        canal               VARCHAR(10) NOT NULL CHECK (canal IN ('EMAIL','WHATSAPP')),
        direccion           VARCHAR(10) NOT NULL CHECK (direccion IN ('ENTRANTE','SALIENTE')),
        contraparte         VARCHAR(255) NOT NULL,
        contraparte_nombre  VARCHAR(255),
        asunto              VARCHAR(500),
        cuerpo              TEXT NOT NULL DEFAULT '',
        proveedor_id        VARCHAR(500),
        message_id          VARCHAR(500),
        en_respuesta_a      INT REFERENCES comunicacion_mensajes(id) ON DELETE SET NULL,
        estado              VARCHAR(12) NOT NULL,
        error               VARCHAR(500),
        leido               BOOLEAN NOT NULL DEFAULT FALSE,
        fecha               TIMESTAMPTZ NOT NULL DEFAULT now(),
        creado_por          INT REFERENCES usuarios(id) ON DELETE SET NULL
      )`);
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_mensajes_proveedor
        ON comunicacion_mensajes (condominio_id, canal, proveedor_id) WHERE proveedor_id IS NOT NULL`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_mensajes_bandeja
        ON comunicacion_mensajes (condominio_id, canal, fecha DESC)`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS comunicacion_mensajes`);
    await qr.query(`DROP TABLE IF EXISTS condominio_comunicaciones`);
    await qr.query(`DROP TABLE IF EXISTS password_reset_codes`);
  }
}
