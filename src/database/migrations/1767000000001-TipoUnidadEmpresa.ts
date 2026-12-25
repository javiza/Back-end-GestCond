import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * El tipo "habitaciones" se reemplaza por "empresa" (las visitas se asignan a un destino).
 * Las organizaciones que habían elegido "habitaciones" pasan a "empresa", sin gastar cambios.
 */
export class TipoUnidadEmpresa1767000000001 implements MigrationInterface {
  name = 'TipoUnidadEmpresa1767000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.reemplazar(queryRunner, 'habitaciones', 'empresa');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.reemplazar(queryRunner, 'empresa', 'habitaciones');
  }

  private async reemplazar(
    queryRunner: QueryRunner,
    anterior: string,
    nuevo: string,
  ): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE condominios DROP CONSTRAINT IF EXISTS ck_condominios_tipo_unidad`,
    );
    await queryRunner.query(
      `UPDATE condominios SET tipo_unidad = '${nuevo}' WHERE tipo_unidad = '${anterior}'`,
    );
    await queryRunner.query(`
      ALTER TABLE condominios
        ADD CONSTRAINT ck_condominios_tipo_unidad
        CHECK (tipo_unidad IS NULL OR tipo_unidad IN ('casas','departamentos','${nuevo}'))`);
  }
}
