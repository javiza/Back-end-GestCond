import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gestión de solicitudes de derechos por la administración del condominio (responsable de los datos):
 * quién atendió, y prórroga única del plazo (30 días corridos adicionales, con motivo).
 */
export class DerechosGestion1765000000004 implements MigrationInterface {
  name = 'DerechosGestion1765000000004';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE solicitudes_derechos ADD COLUMN IF NOT EXISTS prorrogada_en TIMESTAMPTZ`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_derechos ADD COLUMN IF NOT EXISTS atendida_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_titular ADD COLUMN IF NOT EXISTS prorrogada_en TIMESTAMP`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_derechos_condominio ON solicitudes_derechos (condominio_id, estado)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_solicitudes_derechos_condominio`);
    await qr.query(
      `ALTER TABLE solicitudes_titular DROP COLUMN IF EXISTS prorrogada_en`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_derechos DROP COLUMN IF EXISTS atendida_por`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_derechos DROP COLUMN IF EXISTS prorrogada_en`,
    );
  }
}
