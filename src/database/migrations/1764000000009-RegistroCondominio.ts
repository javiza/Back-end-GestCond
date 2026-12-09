import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Datos del condominio para el registro autoservicio:
 * RUT y dirección desglosada (tipo de vía, calle, numeración, comuna, ciudad, región).
 * `pais` (código ISO de 2 letras), `contacto_email` y `direccion` ya existían en condominios.
 * `direccion` queda como texto completo compuesto (útil para mostrar/imprimir).
 */
export class RegistroCondominio1764000000009 implements MigrationInterface {
  name = 'RegistroCondominio1764000000009';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE condominios
        ADD COLUMN IF NOT EXISTS rut      VARCHAR(12),
        ADD COLUMN IF NOT EXISTS tipo_via VARCHAR(20),
        ADD COLUMN IF NOT EXISTS calle    VARCHAR(120),
        ADD COLUMN IF NOT EXISTS numero   VARCHAR(20),
        ADD COLUMN IF NOT EXISTS comuna   VARCHAR(80),
        ADD COLUMN IF NOT EXISTS ciudad   VARCHAR(80),
        ADD COLUMN IF NOT EXISTS region   VARCHAR(80)`);
    // un RUT identifica a un solo condominio (los existentes sin RUT no se ven afectados)
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_condominios_rut
        ON condominios (rut) WHERE rut IS NOT NULL`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS uq_condominios_rut`);
    await qr.query(`
      ALTER TABLE condominios
        DROP COLUMN IF EXISTS region,
        DROP COLUMN IF EXISTS ciudad,
        DROP COLUMN IF EXISTS comuna,
        DROP COLUMN IF EXISTS numero,
        DROP COLUMN IF EXISTS calle,
        DROP COLUMN IF EXISTS tipo_via,
        DROP COLUMN IF EXISTS rut`);
  }
}
