import { MigrationInterface, QueryRunner } from 'typeorm';

/** Constancia de que cada persona ya vio (o decidió omitir) el tutorial guiado; así no se repite en otro dispositivo. */
export class TutorialesVistos1765000000006 implements MigrationInterface {
  name = 'TutorialesVistos1765000000006';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS tutoriales_vistos (
        id BIGSERIAL PRIMARY KEY,
        usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        version VARCHAR(20) NOT NULL,
        estado VARCHAR(12) NOT NULL DEFAULT 'completado' CHECK (estado IN ('completado', 'omitido')),
        visto_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (usuario_id, version)
      )`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS tutoriales_vistos`);
  }
}
