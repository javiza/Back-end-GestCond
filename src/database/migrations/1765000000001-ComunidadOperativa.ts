import { MigrationInterface, QueryRunner } from 'typeorm';

export class ComunidadOperativa1765000000001 implements MigrationInterface {
  name = 'ComunidadOperativa1765000000001';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS comunidad_items (
        id SERIAL PRIMARY KEY,
        condominio_id INT NOT NULL REFERENCES condominios(id) ON DELETE CASCADE,
        tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('ENCOMIENDA','INCIDENTE','RESERVA','MANTENCION','EMERGENCIA')),
        estado VARCHAR(30) NOT NULL DEFAULT 'NUEVO',
        titulo VARCHAR(120) NOT NULL,
        detalle TEXT,
        unidad VARCHAR(120),
        recurso VARCHAR(120),
        fecha_inicio TIMESTAMPTZ,
        fecha_fin TIMESTAMPTZ,
        creado_por INT NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
        usuario_destino_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
        datos JSONB NOT NULL DEFAULT '{}'::jsonb,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_comunidad_fechas CHECK (fecha_fin IS NULL OR fecha_inicio IS NULL OR fecha_fin > fecha_inicio)
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_comunidad_tenant_tipo_fecha ON comunidad_items (condominio_id, tipo, creado_en DESC)`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_comunidad_destinatario ON comunidad_items (condominio_id, usuario_destino_id) WHERE usuario_destino_id IS NOT NULL`,
    );
    await qr.query(`
      CREATE TABLE IF NOT EXISTS notificaciones (
        id BIGSERIAL PRIMARY KEY,
        condominio_id INT NOT NULL REFERENCES condominios(id) ON DELETE CASCADE,
        usuario_destino_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        titulo VARCHAR(160) NOT NULL,
        mensaje TEXT NOT NULL,
        tipo VARCHAR(30) NOT NULL DEFAULT 'GENERAL',
        referencia_tipo VARCHAR(40),
        referencia_id BIGINT,
        leida_en TIMESTAMPTZ,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario_pendientes ON notificaciones (condominio_id, usuario_destino_id, creado_en DESC) WHERE leida_en IS NULL`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario_fecha ON notificaciones (condominio_id, usuario_destino_id, creado_en DESC)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS notificaciones`);
    await qr.query(`DROP TABLE IF EXISTS comunidad_items`);
  }
}
