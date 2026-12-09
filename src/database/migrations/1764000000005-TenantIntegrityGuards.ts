import { MigrationInterface, QueryRunner } from 'typeorm';
import { tableExists } from '../helpers/tenant';

/**
 * Defensa en profundidad a nivel de BD: impide referencias ENTRE condominios.
 * Aunque el backend filtre por condominio, un bug no puede dejar, p. ej., un residente del
 * condominio A apuntando a una casa del condominio B.
 *
 *  - sentri_check_same_condominio(fk_col, tabla_padre): el padre referenciado debe tener el mismo
 *    condominio_id que la fila hija.
 *  - sentri_check_member(fk_col): el usuario referenciado debe pertenecer al condominio de la
 *    fila (usuario_condominio) o ser super_admin.
 * Se usan triggers (no FK compuestas) para respetar los ON DELETE SET NULL existentes.
 */
const SAME_TENANT: [table: string, fk: string, parent: string][] = [
  ['residentes', 'id_casa', 'casas'],
  ['familiares', 'id_residente', 'residentes'],
  ['vehiculos', 'id_casa', 'casas'],
  ['vehiculos', 'id_residente', 'residentes'],
  ['vehiculos', 'id_familiar', 'familiares'],
  ['guardias', 'id_empresa_contratista', 'empresas_contratistas'],
  ['personal_interno', 'id_empresa_contratista', 'empresas_contratistas'],
  ['trabajos', 'id_personal_interno', 'personal_interno'],
  ['turnos', 'id_guardia', 'guardias'],
  ['rondas', 'id_turno', 'turnos'],
  ['registros_ingreso', 'id_guardia', 'guardias'],
  ['registros_ingreso', 'id_autorizacion_qr', 'autorizacion_qr'],
];
const MEMBER: [table: string, fk: string][] = [
  ['residentes', 'id_usuario'],
  ['guardias', 'id_usuario'],
  ['autorizacion_qr', 'id_usuario'],
];

export class TenantIntegrityGuards1764000000005 implements MigrationInterface {
  name = 'TenantIntegrityGuards1764000000005';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE OR REPLACE FUNCTION sentri_check_same_condominio() RETURNS trigger AS $$
      DECLARE
        fk_col text := TG_ARGV[0];
        parent text := TG_ARGV[1];
        fk_val int  := NULLIF(to_jsonb(NEW)->>fk_col, '')::int;
        parent_condo int;
      BEGIN
        IF fk_val IS NULL THEN RETURN NEW; END IF;
        EXECUTE format('SELECT condominio_id FROM %I WHERE id = $1', parent) INTO parent_condo USING fk_val;
        -- si el padre no existe, la FK nativa se encarga de reportarlo
        IF parent_condo IS NOT NULL AND parent_condo IS DISTINCT FROM NEW.condominio_id THEN
          RAISE EXCEPTION 'Referencia entre condominios no permitida: %.% -> %.% (condominio % vs %)',
            TG_TABLE_NAME, fk_col, parent, fk_val, NEW.condominio_id, parent_condo
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);

    await qr.query(`
      CREATE OR REPLACE FUNCTION sentri_check_member() RETURNS trigger AS $$
      DECLARE
        fk_col text := TG_ARGV[0];
        uid int := NULLIF(to_jsonb(NEW)->>fk_col, '')::int;
      BEGIN
        IF uid IS NULL THEN RETURN NEW; END IF;
        IF NOT EXISTS (SELECT 1 FROM usuario_condominio uc
                        WHERE uc.usuario_id = uid AND uc.condominio_id = NEW.condominio_id AND uc.activo)
           AND NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.id = uid AND u.rol::text = 'super_admin')
        THEN
          RAISE EXCEPTION 'El usuario % no pertenece al condominio % (%.%)',
            uid, NEW.condominio_id, TG_TABLE_NAME, fk_col
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);

    for (const [t, fk, parent] of SAME_TENANT) {
      if (!(await tableExists(qr, t))) continue;
      await qr.query(`DROP TRIGGER IF EXISTS trg_tenant_${t}_${fk} ON "${t}"`);
      await qr.query(`
        CREATE TRIGGER trg_tenant_${t}_${fk}
        BEFORE INSERT OR UPDATE OF ${fk}, condominio_id ON "${t}"
        FOR EACH ROW EXECUTE FUNCTION sentri_check_same_condominio('${fk}', '${parent}')`);
    }
    for (const [t, fk] of MEMBER) {
      if (!(await tableExists(qr, t))) continue;
      await qr.query(`DROP TRIGGER IF EXISTS trg_member_${t}_${fk} ON "${t}"`);
      await qr.query(`
        CREATE TRIGGER trg_member_${t}_${fk}
        BEFORE INSERT OR UPDATE OF ${fk}, condominio_id ON "${t}"
        FOR EACH ROW EXECUTE FUNCTION sentri_check_member('${fk}')`);
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    for (const [t, fk] of SAME_TENANT) {
      if (await tableExists(qr, t))
        await qr.query(
          `DROP TRIGGER IF EXISTS trg_tenant_${t}_${fk} ON "${t}"`,
        );
    }
    for (const [t, fk] of MEMBER) {
      if (await tableExists(qr, t))
        await qr.query(
          `DROP TRIGGER IF EXISTS trg_member_${t}_${fk} ON "${t}"`,
        );
    }
    await qr.query(`DROP FUNCTION IF EXISTS sentri_check_same_condominio()`);
    await qr.query(`DROP FUNCTION IF EXISTS sentri_check_member()`);
  }
}
