import { MigrationInterface, QueryRunner } from 'typeorm';

/** Evita ingresos duplicados: un reintento llega con la misma clave y no crea otro registro. */
export class ClaveEnvioRegistroIngreso1767000000002
  implements MigrationInterface
{
  name = 'ClaveEnvioRegistroIngreso1767000000002';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE registros_ingreso ADD COLUMN IF NOT EXISTS clave_envio uuid`,
    );
    // Única por condominio; los registros antiguos quedan sin clave (NULL) y no chocan entre sí
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_registros_ingreso_clave_envio
         ON registros_ingreso (condominio_id, clave_envio) WHERE clave_envio IS NOT NULL`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS uq_registros_ingreso_clave_envio`);
    await qr.query(
      `ALTER TABLE registros_ingreso DROP COLUMN IF EXISTS clave_envio`,
    );
  }
}
