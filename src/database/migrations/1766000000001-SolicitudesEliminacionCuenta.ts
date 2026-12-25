import { MigrationInterface, QueryRunner } from 'typeorm';

/** Solicitudes externas de eliminación individual, independientes de la baja de un condominio. */
export class SolicitudesEliminacionCuenta1766000000001
  implements MigrationInterface
{
  name = 'SolicitudesEliminacionCuenta1766000000001';

  async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitudes_eliminacion_cuenta (
        id BIGSERIAL PRIMARY KEY,
        nombre VARCHAR(120) NOT NULL,
        email VARCHAR(100) NOT NULL,
        condominio VARCHAR(120),
        tipo_cuenta VARCHAR(20) NOT NULL CHECK (tipo_cuenta IN ('residente','guardia','administrador','otro')),
        detalle VARCHAR(1000),
        estado VARCHAR(20) NOT NULL DEFAULT 'RECIBIDA' CHECK (estado IN ('RECIBIDA','EN_VERIFICACION','EN_PROCESO','RESUELTA','RECHAZADA')),
        fecha_recepcion TIMESTAMPTZ NOT NULL DEFAULT now(),
        fecha_resolucion TIMESTAMPTZ,
        resolucion TEXT
      )
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_eliminacion_email_fecha ON solicitudes_eliminacion_cuenta (lower(email), fecha_recepcion DESC)`,
    );
  }

  async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `DROP INDEX IF EXISTS idx_solicitudes_eliminacion_email_fecha`,
    );
    await qr.query(`DROP TABLE IF EXISTS solicitudes_eliminacion_cuenta`);
  }
}
