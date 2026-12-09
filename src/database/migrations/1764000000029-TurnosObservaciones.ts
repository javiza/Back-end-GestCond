import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA: crea turnos_observaciones, las novedades que el guardia a cargo anota durante
 * el turno (con hora), entre la observación de inicio y la de término.
 */
export class TurnosObservaciones1764000000029 implements MigrationInterface {
  name = 'TurnosObservaciones1764000000029';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS turnos_observaciones (
        id             SERIAL PRIMARY KEY,
        condominio_id  INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        id_turno       INT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
        id_guardia     INT REFERENCES guardias(id) ON DELETE SET NULL,
        observacion    TEXT NOT NULL,
        fecha_hora     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fecha_edicion  TIMESTAMP
      )
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_turnos_obs_turno ON turnos_observaciones (id_turno, fecha_hora)`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_turnos_obs_condominio ON turnos_observaciones (condominio_id)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS turnos_observaciones`);
  }
}
