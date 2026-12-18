import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Corte de acceso por falta de pago + plazo de retención de datos.
 * 100 % ADITIVA: una columna nullable y un índice parcial.
 *
 *  - suscripciones.acceso_cortado_en: momento en que el condominio perdió el acceso por no pagar.
 *    Desde ahí corren SUSCRIPCION_DIAS_RETENCION días (14) y luego se borran sus datos.
 *    Se limpia (NULL) apenas se paga y el servicio se restaura.
 *  - Las suscripciones que YA están cortadas al desplegar reciben un plazo nuevo de 14 días
 *    (acceso_cortado_en = ahora): nadie se borra por un corte anterior a esta migración.
 */
export class CorteAccesoRetencionDatos1765000000004
  implements MigrationInterface
{
  name = 'CorteAccesoRetencionDatos1765000000004';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE suscripciones ADD COLUMN IF NOT EXISTS acceso_cortado_en TIMESTAMP NULL`,
    );
    await qr.query(`
      UPDATE suscripciones SET acceso_cortado_en = NOW()
       WHERE acceso_cortado_en IS NULL
         AND (estado IN ('SUSPENDED','EXPIRED','CANCELLED')
              OR (estado = 'PAST_DUE' AND periodo_actual_fin IS NULL))`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_suscripciones_corte
        ON suscripciones (acceso_cortado_en) WHERE acceso_cortado_en IS NOT NULL`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS idx_suscripciones_corte`);
    await qr.query(
      `ALTER TABLE suscripciones DROP COLUMN IF EXISTS acceso_cortado_en`,
    );
  }
}
