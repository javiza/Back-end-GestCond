import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 100 % ADITIVA. Permite que cada condominio elija cómo se llaman sus unidades en la app
 * (casas, habitaciones o departamentos).
 *  - tipo_unidad: NULL = el administrador aún no lo ha elegido (la app se lo pregunta al ingresar).
 *  - cambios_tipo_unidad: cuántas veces lo cambió DESPUÉS de la elección inicial (máximo 2).
 */
export class TipoUnidadCondominio1764000000022 implements MigrationInterface {
  name = 'TipoUnidadCondominio1764000000022';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      ALTER TABLE condominios
        ADD COLUMN IF NOT EXISTS tipo_unidad VARCHAR(20),
        ADD COLUMN IF NOT EXISTS cambios_tipo_unidad SMALLINT NOT NULL DEFAULT 0`);
    await qr.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'ck_condominios_tipo_unidad'
        ) THEN
          ALTER TABLE condominios
            ADD CONSTRAINT ck_condominios_tipo_unidad
            CHECK (tipo_unidad IS NULL OR tipo_unidad IN ('casas','habitaciones','departamentos'));
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'ck_condominios_cambios_tipo_unidad'
        ) THEN
          ALTER TABLE condominios
            ADD CONSTRAINT ck_condominios_cambios_tipo_unidad
            CHECK (cambios_tipo_unidad BETWEEN 0 AND 2);
        END IF;
      END $$;`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE condominios DROP CONSTRAINT IF EXISTS ck_condominios_tipo_unidad`,
    );
    await qr.query(
      `ALTER TABLE condominios DROP CONSTRAINT IF EXISTS ck_condominios_cambios_tipo_unidad`,
    );
    await qr.query(`
      ALTER TABLE condominios
        DROP COLUMN IF EXISTS tipo_unidad,
        DROP COLUMN IF EXISTS cambios_tipo_unidad`);
  }
}
