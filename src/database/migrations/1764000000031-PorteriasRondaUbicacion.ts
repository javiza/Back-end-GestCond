import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA: porterías, guardia de ronda de cada turno y ubicaciones GPS compartidas.
 */
export class PorteriasRondaUbicacion1764000000031
  implements MigrationInterface
{
  name = 'PorteriasRondaUbicacion1764000000031';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS porterias (
        id             SERIAL PRIMARY KEY,
        condominio_id  INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        nombre         VARCHAR(60) NOT NULL,
        activa         BOOLEAN NOT NULL DEFAULT TRUE
      )
    `);
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_porterias_nombre ON porterias (condominio_id, lower(nombre))`,
    );
    await qr.query(
      `ALTER TABLE turnos ADD COLUMN IF NOT EXISTS id_porteria INT REFERENCES porterias(id) ON DELETE SET NULL`,
    );
    await qr.query(
      `ALTER TABLE turnos ADD COLUMN IF NOT EXISTS id_guardia_ronda INT REFERENCES guardias(id) ON DELETE SET NULL`,
    );
    // Una portería solo puede tener un turno en curso a la vez
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_turnos_porteria_abierta ON turnos (id_porteria)
        WHERE observacion_termino IS NULL AND id_porteria IS NOT NULL`,
    );
    await qr.query(`
      CREATE TABLE IF NOT EXISTS ubicaciones_guardia (
        id             SERIAL PRIMARY KEY,
        condominio_id  INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        id_guardia     INT NOT NULL REFERENCES guardias(id) ON DELETE CASCADE,
        id_turno       INT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
        latitud        DOUBLE PRECISION NOT NULL,
        longitud       DOUBLE PRECISION NOT NULL,
        precision_m    REAL,
        origen         VARCHAR(12) NOT NULL,
        para_todos     BOOLEAN NOT NULL DEFAULT FALSE,
        destinatarios  INT[] NOT NULL DEFAULT '{}',
        fecha_hora     TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_ubicaciones_cond_fecha ON ubicaciones_guardia (condominio_id, fecha_hora DESC)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS ubicaciones_guardia`);
    await qr.query(`DROP INDEX IF EXISTS uq_turnos_porteria_abierta`);
    await qr.query(`ALTER TABLE turnos DROP COLUMN IF EXISTS id_guardia_ronda`);
    await qr.query(`ALTER TABLE turnos DROP COLUMN IF EXISTS id_porteria`);
    await qr.query(`DROP TABLE IF EXISTS porterias`);
  }
}
