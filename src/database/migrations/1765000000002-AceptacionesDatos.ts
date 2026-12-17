import { MigrationInterface, QueryRunner } from 'typeorm';

/** Constancia de la aceptación de la política de privacidad / tratamiento de datos personales. */
export class AceptacionesDatos1765000000002 implements MigrationInterface {
  name = 'AceptacionesDatos1765000000002';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS aceptaciones_datos (
        id BIGSERIAL PRIMARY KEY,
        usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        condominio_id INT REFERENCES condominios(id) ON DELETE CASCADE,
        version_politica VARCHAR(20) NOT NULL,
        aceptado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_aceptaciones_datos_usuario ON aceptaciones_datos (usuario_id, aceptado_en DESC)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS aceptaciones_datos`);
  }
}
