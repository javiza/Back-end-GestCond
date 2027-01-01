import { MigrationInterface, QueryRunner } from 'typeorm';

/** Cada cliente elige si recibe boleta o factura. */
export class TipoDocumento1768000000002 implements MigrationInterface {
  name = 'TipoDocumento1768000000002';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE datos_facturacion ADD COLUMN IF NOT EXISTS tipo_documento varchar(10)
         NOT NULL DEFAULT 'BOLETA' CHECK (tipo_documento IN ('BOLETA','FACTURA'))`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE datos_facturacion DROP COLUMN IF EXISTS tipo_documento`,
    );
  }
}
