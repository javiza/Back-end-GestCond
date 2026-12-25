import { MigrationInterface, QueryRunner } from 'typeorm';

/** Impide dos cobros en curso para la misma suscripción (doble clic, dos pestañas, cron + botón). */
export class UnCobroPendientePorSuscripcion1766000000003
  implements MigrationInterface
{
  name = 'UnCobroPendientePorSuscripcion1766000000003';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_un_pendiente
         ON pagos (suscripcion_id) WHERE estado = 'PENDIENTE' AND proveedor = 'FLOW'`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS uq_pagos_un_pendiente`);
  }
}
