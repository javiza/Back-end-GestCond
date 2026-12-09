import { MigrationInterface, QueryRunner } from 'typeorm';
import { tableExists } from '../helpers/tenant';

/**
 * Repone los triggers de auditoría del esquema base que falten. Ocurre cuando la inicialización de
 * una BD vacía se interrumpió después de crear las tablas: el siguiente arranque las ve creadas y
 * no la repite. En una BD completa no cambia nada.
 */
const TABLAS = [
  'usuarios',
  'residentes',
  'guardias',
  'empresas_contratistas',
  'registros_ingreso',
];

export class TriggersAuditoriaBase1764000000018 implements MigrationInterface {
  name = 'TriggersAuditoriaBase1764000000018';

  public async up(qr: QueryRunner): Promise<void> {
    for (const t of TABLAS) {
      if (!(await tableExists(qr, t))) continue;
      const existe = await qr.query(
        `SELECT 1 FROM pg_trigger WHERE tgname = $1 AND tgrelid = to_regclass($2)`,
        [`trg_audit_${t}`, `public.${t}`],
      );
      if (existe.length) continue;
      await qr.query(`CREATE TRIGGER trg_audit_${t} AFTER INSERT OR UPDATE OR DELETE ON "${t}"
                        FOR EACH ROW EXECUTE FUNCTION log_auditoria()`);
    }
  }

  public async down(): Promise<void> {
    // Los triggers pertenecen al esquema base: no se quitan.
  }
}
