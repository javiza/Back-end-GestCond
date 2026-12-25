import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Registro de las solicitudes de derechos de los titulares de datos personales
 * (acceso, rectificación, supresión, oposición, portabilidad y bloqueo).
 * La ley exige responder dentro de plazo: `vence_en` lo deja explícito (30 días corridos).
 */
export class SolicitudesDerechos1765000000003 implements MigrationInterface {
  name = 'SolicitudesDerechos1765000000003';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitudes_derechos (
        id BIGSERIAL PRIMARY KEY,
        usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        condominio_id INT REFERENCES condominios(id) ON DELETE SET NULL,
        tipo VARCHAR(20) NOT NULL
          CHECK (tipo IN ('acceso','rectificacion','supresion','oposicion','portabilidad','bloqueo')),
        detalle VARCHAR(1000),
        estado VARCHAR(20) NOT NULL DEFAULT 'pendiente'
          CHECK (estado IN ('pendiente','en_proceso','resuelta','rechazada')),
        respuesta VARCHAR(1000),
        creada_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        vence_en TIMESTAMPTZ NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '30 days'),
        resuelta_en TIMESTAMPTZ
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_derechos_usuario ON solicitudes_derechos (usuario_id, creada_en DESC)`,
    );
    // Fecha de baja de la cuenta: permite anonimizar tras el plazo de conservación (retencion.cron.ts).
    await qr.query(
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS desactivado_en TIMESTAMPTZ`,
    );
    await qr.query(`
      CREATE OR REPLACE FUNCTION usuarios_marcar_baja() RETURNS trigger AS $$
      BEGIN
        IF NEW.activo = FALSE AND (OLD.activo IS DISTINCT FROM FALSE) THEN
          NEW.desactivado_en := now();
        ELSIF NEW.activo = TRUE THEN
          NEW.desactivado_en := NULL;
        END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql`);
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_marcar_baja ON usuarios`,
    );
    await qr.query(`
      CREATE TRIGGER trg_usuarios_marcar_baja BEFORE UPDATE OF activo ON usuarios
      FOR EACH ROW EXECUTE FUNCTION usuarios_marcar_baja()`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_derechos_abiertas ON solicitudes_derechos (vence_en) WHERE estado IN ('pendiente','en_proceso')`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_marcar_baja ON usuarios`,
    );
    await qr.query(`DROP FUNCTION IF EXISTS usuarios_marcar_baja()`);
    await qr.query(`ALTER TABLE usuarios DROP COLUMN IF EXISTS desactivado_en`);
    await qr.query(`DROP TABLE IF EXISTS solicitudes_derechos`);
  }
}
