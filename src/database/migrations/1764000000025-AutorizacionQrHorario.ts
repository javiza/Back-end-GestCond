import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA. Horario en que se espera la llegada de la visita (un rango o una hora y fecha
 * puntuales). Las autorizaciones existentes quedan sin horario, es decir, sin restricción.
 */
export class AutorizacionQrHorario1764000000025 implements MigrationInterface {
  name = 'AutorizacionQrHorario1764000000025';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE autorizacion_qr ADD COLUMN IF NOT EXISTS llegada_desde TIMESTAMPTZ`,
    );
    await qr.query(
      `ALTER TABLE autorizacion_qr ADD COLUMN IF NOT EXISTS llegada_hasta TIMESTAMPTZ`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE autorizacion_qr DROP COLUMN IF EXISTS llegada_hasta`,
    );
    await qr.query(
      `ALTER TABLE autorizacion_qr DROP COLUMN IF EXISTS llegada_desde`,
    );
  }
}
