import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA y opcional: un guardia puede quedar asignado a una portería y cada registro de
 * ingreso guarda en qué portería se hizo (para el análisis por portería). Todo admite NULL.
 */
export class PorteriasGuardiasAnalisis1764000000032
  implements MigrationInterface
{
  name = 'PorteriasGuardiasAnalisis1764000000032';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE guardias ADD COLUMN IF NOT EXISTS id_porteria INT REFERENCES porterias(id) ON DELETE SET NULL`,
    );
    await qr.query(
      `ALTER TABLE registros_ingreso ADD COLUMN IF NOT EXISTS id_porteria INT REFERENCES porterias(id) ON DELETE SET NULL`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_guardias_porteria ON guardias (id_porteria) WHERE id_porteria IS NOT NULL`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_registros_porteria_fecha ON registros_ingreso (condominio_id, id_porteria, fecha_hora_ingreso DESC) WHERE id_porteria IS NOT NULL`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_registros_porteria_fecha`);
    await qr.query(`DROP INDEX IF EXISTS idx_guardias_porteria`);
    await qr.query(
      `ALTER TABLE registros_ingreso DROP COLUMN IF EXISTS id_porteria`,
    );
    await qr.query(`ALTER TABLE guardias DROP COLUMN IF EXISTS id_porteria`);
  }
}
