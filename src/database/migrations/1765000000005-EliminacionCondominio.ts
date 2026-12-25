import { MigrationInterface, QueryRunner } from 'typeorm';

/** Eliminación de la cuenta por el administrador: baja inmediata y borrado de datos tras un plazo de gracia. */
export class EliminacionCondominio1765000000005 implements MigrationInterface {
  name = 'EliminacionCondominio1765000000005';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE condominios ADD COLUMN IF NOT EXISTS eliminacion_programada_en TIMESTAMPTZ`,
    );
    await qr.query(
      `ALTER TABLE condominios ADD COLUMN IF NOT EXISTS eliminacion_solicitada_por INT`,
    );
    await qr.query(
      `ALTER TABLE condominios ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_condominios_eliminacion ON condominios (eliminacion_programada_en)
         WHERE eliminacion_programada_en IS NOT NULL AND eliminado_en IS NULL`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_condominios_eliminacion`);
    await qr.query(
      `ALTER TABLE condominios DROP COLUMN IF EXISTS eliminado_en`,
    );
    await qr.query(
      `ALTER TABLE condominios DROP COLUMN IF EXISTS eliminacion_solicitada_por`,
    );
    await qr.query(
      `ALTER TABLE condominios DROP COLUMN IF EXISTS eliminacion_programada_en`,
    );
  }
}
