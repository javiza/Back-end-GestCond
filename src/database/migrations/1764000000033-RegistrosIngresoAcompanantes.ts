import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA. Cuando en un mismo vehículo entra más de una persona y el guardia las registra a
 * mano, cada acompañante queda como un registro propio (nombre y RUT opcional, con la patente del
 * vehículo) ligado al registro principal. Al borrar el principal se borran sus acompañantes.
 */
export class RegistrosIngresoAcompanantes1764000000033
  implements MigrationInterface
{
  name = 'RegistrosIngresoAcompanantes1764000000033';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE registros_ingreso
         ADD COLUMN IF NOT EXISTS id_registro_principal INT REFERENCES registros_ingreso(id) ON DELETE CASCADE`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_registros_principal
         ON registros_ingreso (id_registro_principal) WHERE id_registro_principal IS NOT NULL`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_registros_principal`);
    await qr.query(
      `ALTER TABLE registros_ingreso DROP COLUMN IF EXISTS id_registro_principal`,
    );
  }
}
