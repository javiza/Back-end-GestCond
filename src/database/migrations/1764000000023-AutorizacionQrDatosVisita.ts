import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA. La autorización QR del locatario ahora lleva los mismos datos que el guardia
 * pide al registrar una visita (RUT, vehículo, tipo de visita y destino). Las autorizaciones ya
 * creadas quedan con tipo 'visita' y el resto en NULL.
 */
export class AutorizacionQrDatosVisita1764000000023
  implements MigrationInterface
{
  name = 'AutorizacionQrDatosVisita1764000000023';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE autorizacion_qr
        ADD COLUMN IF NOT EXISTS rut VARCHAR(12),
        ADD COLUMN IF NOT EXISTS patente VARCHAR(10),
        ADD COLUMN IF NOT EXISTS tipo_vehiculo VARCHAR(20),
        ADD COLUMN IF NOT EXISTS tipo_visita VARCHAR(20) NOT NULL DEFAULT 'visita',
        ADD COLUMN IF NOT EXISTS lugar_destino VARCHAR(100)`);
    await qr.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'ck_autorizacion_qr_tipo_visita'
        ) THEN
          ALTER TABLE autorizacion_qr
            ADD CONSTRAINT ck_autorizacion_qr_tipo_visita
            CHECK (tipo_visita IN ('visita','delivery','trabajador'));
        END IF;
      END $$;`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE autorizacion_qr DROP CONSTRAINT IF EXISTS ck_autorizacion_qr_tipo_visita`,
    );
    await qr.query(`
      ALTER TABLE autorizacion_qr
        DROP COLUMN IF EXISTS rut,
        DROP COLUMN IF EXISTS patente,
        DROP COLUMN IF EXISTS tipo_vehiculo,
        DROP COLUMN IF EXISTS tipo_visita,
        DROP COLUMN IF EXISTS lugar_destino`);
  }
}
