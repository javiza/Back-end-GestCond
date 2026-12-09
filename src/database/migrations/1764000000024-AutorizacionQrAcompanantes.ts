import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA. Una autorización QR puede llevar varias personas (todas llegan juntas en el
 * mismo vehículo): la persona principal sigue en autorizacion_qr y el resto, aquí.
 * Al borrar la autorización se borran sus acompañantes.
 */
export class AutorizacionQrAcompanantes1764000000024
  implements MigrationInterface
{
  name = 'AutorizacionQrAcompanantes1764000000024';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS autorizacion_qr_acompanantes (
        id               SERIAL PRIMARY KEY,
        condominio_id    INT NOT NULL REFERENCES condominios(id),
        autorizacion_id  INT NOT NULL REFERENCES autorizacion_qr(id) ON DELETE CASCADE,
        nombre           VARCHAR(100) NOT NULL,
        rut              VARCHAR(12),
        fecha_creacion   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_qr_acompanantes_autorizacion
        ON autorizacion_qr_acompanantes (autorizacion_id)`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS autorizacion_qr_acompanantes`);
  }
}
