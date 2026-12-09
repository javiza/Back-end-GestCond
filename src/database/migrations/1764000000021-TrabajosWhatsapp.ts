import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA (solo agrega columnas/índices nuevos, con valores por defecto).
 *  - personal_interno: telefono (E.164) para avisarle por WhatsApp y wa_ultimo_mensaje (último
 *    mensaje que escribió al número del condominio; abre la ventana gratuita de 24 h de Meta).
 *  - trabajos: estado que informa el trabajador por WhatsApp (ASIGNADO / TERMINADO / PENDIENTE /
 *    NO_TERMINADO / NO_REALIZADO), su observación y el estado del aviso enviado.
 */
export class TrabajosWhatsapp1764000000021 implements MigrationInterface {
  name = 'TrabajosWhatsapp1764000000021';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE personal_interno
        ADD COLUMN IF NOT EXISTS telefono          VARCHAR(20),
        ADD COLUMN IF NOT EXISTS wa_ultimo_mensaje TIMESTAMPTZ`);

    await qr.query(`
      ALTER TABLE trabajos
        ADD COLUMN IF NOT EXISTS estado VARCHAR(15) NOT NULL DEFAULT 'ASIGNADO'
          CHECK (estado IN ('ASIGNADO','TERMINADO','PENDIENTE','NO_TERMINADO','NO_REALIZADO')),
        ADD COLUMN IF NOT EXISTS observacion_trabajador TEXT,
        ADD COLUMN IF NOT EXISTS fecha_respuesta        TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS esperando_observacion  BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS token                  VARCHAR(16),
        ADD COLUMN IF NOT EXISTS aviso_estado           VARCHAR(12) NOT NULL DEFAULT 'SIN_ENVIAR'
          CHECK (aviso_estado IN ('SIN_ENVIAR','PENDIENTE','ENVIADO','FALLIDO','SIN_TELEFONO')),
        ADD COLUMN IF NOT EXISTS aviso_enviado_en       TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS aviso_error            VARCHAR(500),
        ADD COLUMN IF NOT EXISTS recordatorio_enviado   BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS wa_message_id          VARCHAR(500)`);

    await qr.query(`
      UPDATE trabajos
         SET token = substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 16)
       WHERE token IS NULL`);
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_trabajos_token ON trabajos (token) WHERE token IS NOT NULL`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_trabajos_estado ON trabajos (condominio_id, estado)`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_trabajos_aviso_pendiente
        ON trabajos (condominio_id) WHERE aviso_estado = 'PENDIENTE'`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_trabajos_aviso_pendiente`);
    await qr.query(`DROP INDEX IF EXISTS idx_trabajos_estado`);
    await qr.query(`DROP INDEX IF EXISTS uq_trabajos_token`);
    await qr.query(`
      ALTER TABLE trabajos
        DROP COLUMN IF EXISTS wa_message_id,
        DROP COLUMN IF EXISTS recordatorio_enviado,
        DROP COLUMN IF EXISTS aviso_error,
        DROP COLUMN IF EXISTS aviso_enviado_en,
        DROP COLUMN IF EXISTS aviso_estado,
        DROP COLUMN IF EXISTS token,
        DROP COLUMN IF EXISTS esperando_observacion,
        DROP COLUMN IF EXISTS fecha_respuesta,
        DROP COLUMN IF EXISTS observacion_trabajador,
        DROP COLUMN IF EXISTS estado`);
    await qr.query(`
      ALTER TABLE personal_interno
        DROP COLUMN IF EXISTS wa_ultimo_mensaje,
        DROP COLUMN IF EXISTS telefono`);
  }
}
