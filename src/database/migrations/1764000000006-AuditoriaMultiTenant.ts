import { MigrationInterface, QueryRunner } from 'typeorm';
import { firstCondominioId, tableExists } from '../helpers/tenant';

/**
 * Auditoría con contexto de condominio.
 *  - auditoria: + condominio_id (NULL = evento de plataforma), + registro_id, + detalle (jsonb).
 *  - Los eventos históricos se asignan al condominio #1.
 *  - log_auditoria(): ahora registra condominio y id del registro afectado; el id de usuario sigue
 *    saliendo de id_usuario cuando la tabla lo tiene (comportamiento previo). La auditoría del
 *    ACTOR real de cada operación la escribe el backend (detalle/id_usuario) en la Fase 3.
 *  - Se amplía la cobertura de triggers a casas, vehiculos, familiares, personal_interno,
 *    autorizacion_qr, condominios y usuario_condominio.
 */
const NEW_AUDITED = [
  'casas',
  'vehiculos',
  'familiares',
  'personal_interno',
  'autorizacion_qr',
  'condominios',
  'usuario_condominio',
];

export class AuditoriaMultiTenant1764000000006 implements MigrationInterface {
  name = 'AuditoriaMultiTenant1764000000006';

  public async up(qr: QueryRunner): Promise<void> {
    const t1 = await firstCondominioId(qr);
    await qr.query(
      `ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS condominio_id INT NULL`,
    );
    await qr.query(
      `ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS registro_id INT NULL`,
    );
    await qr.query(
      `ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS detalle JSONB NULL`,
    );
    await qr.query(
      `UPDATE auditoria SET condominio_id = ${t1} WHERE condominio_id IS NULL`,
    );
    await qr.query(
      `ALTER TABLE auditoria DROP CONSTRAINT IF EXISTS fk_auditoria_condominio`,
    );
    await qr.query(`ALTER TABLE auditoria ADD CONSTRAINT fk_auditoria_condominio
                      FOREIGN KEY (condominio_id) REFERENCES condominios(id) ON DELETE RESTRICT`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_auditoria_cond_fecha ON auditoria (condominio_id, fecha DESC)`,
    );

    await qr.query(`
      CREATE OR REPLACE FUNCTION log_auditoria() RETURNS trigger AS $$
      DECLARE
        r jsonb;
      BEGIN
        IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
        INSERT INTO auditoria (accion, tabla_afectada, id_usuario, condominio_id, registro_id)
        VALUES (TG_OP, TG_TABLE_NAME,
                NULLIF(r->>'id_usuario', '')::int,
                NULLIF(r->>'condominio_id', '')::int,
                NULLIF(r->>'id', '')::int);
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);

    for (const t of NEW_AUDITED) {
      if (!(await tableExists(qr, t))) continue;
      await qr.query(`DROP TRIGGER IF EXISTS trg_audit_${t} ON "${t}"`);
      await qr.query(`CREATE TRIGGER trg_audit_${t} AFTER INSERT OR UPDATE OR DELETE ON "${t}"
                        FOR EACH ROW EXECUTE FUNCTION log_auditoria()`);
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    for (const t of NEW_AUDITED) {
      if (await tableExists(qr, t))
        await qr.query(`DROP TRIGGER IF EXISTS trg_audit_${t} ON "${t}"`);
    }
    // función original (condominio.sql)
    await qr.query(`
      CREATE OR REPLACE FUNCTION log_auditoria() RETURNS TRIGGER AS $$
      DECLARE v_user_id INT;
      BEGIN
        BEGIN
          IF TG_OP IN ('INSERT','UPDATE') THEN v_user_id := NEW.id_usuario;
          ELSE v_user_id := OLD.id_usuario; END IF;
        EXCEPTION WHEN others THEN v_user_id := NULL;
        END;
        INSERT INTO auditoria (accion, tabla_afectada, id_usuario) VALUES (TG_OP, TG_TABLE_NAME, v_user_id);
        RETURN COALESCE(NEW, OLD);
      END; $$ LANGUAGE plpgsql`);
    await qr.query(`DROP INDEX IF EXISTS idx_auditoria_cond_fecha`);
    await qr.query(
      `ALTER TABLE auditoria DROP CONSTRAINT IF EXISTS fk_auditoria_condominio`,
    );
    await qr.query(`ALTER TABLE auditoria DROP COLUMN IF EXISTS detalle`);
    await qr.query(`ALTER TABLE auditoria DROP COLUMN IF EXISTS registro_id`);
    await qr.query(`ALTER TABLE auditoria DROP COLUMN IF EXISTS condominio_id`);
  }
}
