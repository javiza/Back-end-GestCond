import { MigrationInterface, QueryRunner } from 'typeorm';

/** Marca qué residentes son dueños de la vivienda. Solo agrega una columna (por defecto: no). */
export class ResidenteDueno1764000000017 implements MigrationInterface {
  name = 'ResidenteDueno1764000000017';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE residentes ADD COLUMN IF NOT EXISTS es_dueno BOOLEAN NOT NULL DEFAULT FALSE`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`ALTER TABLE residentes DROP COLUMN IF EXISTS es_dueno`);
  }
}
