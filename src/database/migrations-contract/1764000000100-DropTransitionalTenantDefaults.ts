import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  TENANT_TABLES,
  columnExists,
  firstCondominioId,
  tableExists,
} from '../helpers/tenant';

/**
 * FASE "CONTRACT": quita el DEFAULT transitorio de condominio_id.
 * Ejecutar SOLO cuando el backend multi-tenant ya está desplegado y es el único que escribe en
 * esta BD (desde ese momento, un INSERT sin condominio_id falla en vez de caer en el condominio 1).
 *   npm run migration:contract:run
 */
export class DropTransitionalTenantDefaults1764000000100
  implements MigrationInterface
{
  name = 'DropTransitionalTenantDefaults1764000000100';

  public async up(qr: QueryRunner): Promise<void> {
    for (const t of TENANT_TABLES) {
      if (
        (await tableExists(qr, t)) &&
        (await columnExists(qr, t, 'condominio_id'))
      ) {
        await qr.query(
          `ALTER TABLE "${t}" ALTER COLUMN condominio_id DROP DEFAULT`,
        );
      }
    }
    // Spark ya envía condominio_id en cada evento: la tabla de tiempo real tampoco admite el default
    if (
      (
        await qr.query(
          `SELECT to_regclass('analytics.visitas_tiempo_real') AS t`,
        )
      )[0]?.t
    ) {
      await qr.query(
        `ALTER TABLE analytics.visitas_tiempo_real ALTER COLUMN condominio_id DROP DEFAULT`,
      );
    }
    // el backend nuevo asigna la membresía explícitamente
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_default_membership ON usuarios`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    const t1 = await firstCondominioId(qr);
    for (const t of TENANT_TABLES) {
      if (
        (await tableExists(qr, t)) &&
        (await columnExists(qr, t, 'condominio_id'))
      ) {
        await qr.query(
          `ALTER TABLE "${t}" ALTER COLUMN condominio_id SET DEFAULT ${t1}`,
        );
      }
    }
    if (
      (
        await qr.query(
          `SELECT to_regclass('analytics.visitas_tiempo_real') AS t`,
        )
      )[0]?.t
    ) {
      await qr.query(
        `ALTER TABLE analytics.visitas_tiempo_real ALTER COLUMN condominio_id SET DEFAULT ${t1}`,
      );
    }
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_default_membership ON usuarios`,
    );
    await qr.query(`CREATE TRIGGER trg_usuarios_default_membership AFTER INSERT ON usuarios
                      FOR EACH ROW EXECUTE FUNCTION sentri_default_membership()`);
  }
}
