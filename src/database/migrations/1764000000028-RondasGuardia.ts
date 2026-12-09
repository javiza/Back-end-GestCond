import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cada ronda guarda qué guardia la hizo (el guardia a cargo del turno o uno de apoyo).
 * Las rondas anteriores se atribuyen al guardia a cargo de su turno, que era quien las registraba.
 */
export class RondasGuardia1764000000028 implements MigrationInterface {
  name = 'RondasGuardia1764000000028';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE rondas
        ADD COLUMN IF NOT EXISTS id_guardia INT REFERENCES guardias(id) ON DELETE SET NULL
    `);
    await qr.query(`
      UPDATE rondas r
         SET id_guardia = t.id_guardia
        FROM turnos t
       WHERE r.id_turno = t.id AND r.id_guardia IS NULL
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_rondas_guardia ON rondas (id_guardia)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_rondas_guardia`);
    await qr.query(`ALTER TABLE rondas DROP COLUMN IF EXISTS id_guardia`);
  }
}
