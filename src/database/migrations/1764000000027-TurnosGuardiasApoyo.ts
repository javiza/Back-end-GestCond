import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Un turno tiene un guardia a cargo (turnos.id_guardia), que hace todos los registros, y puede
 * tener otros guardias de apoyo. Esta tabla guarda solo a los de apoyo.
 * Se borra sola al eliminar el turno o el guardia; el condominio se deduce del turno.
 */
export class TurnosGuardiasApoyo1764000000027 implements MigrationInterface {
  name = 'TurnosGuardiasApoyo1764000000027';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS turnos_guardias_apoyo (
        id_turno   INT NOT NULL REFERENCES turnos(id)   ON DELETE CASCADE,
        id_guardia INT NOT NULL REFERENCES guardias(id) ON DELETE CASCADE,
        PRIMARY KEY (id_turno, id_guardia)
      )
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_turnos_guardias_apoyo_guardia ON turnos_guardias_apoyo (id_guardia)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS turnos_guardias_apoyo`);
  }
}
