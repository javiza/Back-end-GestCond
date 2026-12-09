import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  TENANT_TABLES,
  columnExists,
  firstCondominioId,
  tableExists,
} from '../helpers/tenant';

/**
 * Agrega condominio_id a todas las tablas con datos de un condominio y asocia los datos
 * existentes al condominio #1.
 *
 * Patrón expand/contract:
 *  - ADD COLUMN ... NOT NULL DEFAULT <id del condominio 1> es una operación de solo metadatos
 *    en PostgreSQL 11+ (no reescribe la tabla, instantánea incluso con millones de filas).
 *  - El DEFAULT es TRANSITORIO: permite que el backend antiguo siga insertando sin conocer los
 *    condominios. Se elimina con la migración "contract" (npm run migration:contract:run) cuando
 *    solo el backend nuevo escribe en esta BD.
 *  - auditoria.condominio_id es NULLABLE a propósito (eventos de plataforma, p. ej. usuarios).
 */
export class AddCondominioIdToTenantTables1764000000003
  implements MigrationInterface
{
  name = 'AddCondominioIdToTenantTables1764000000003';

  public async up(qr: QueryRunner): Promise<void> {
    const t1 = await firstCondominioId(qr);

    for (const t of TENANT_TABLES) {
      if (!(await tableExists(qr, t))) {
        console.warn(`[condominio_id] tabla ${t} no existe, se omite`);
        continue;
      }
      await qr.query(
        `ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS condominio_id INT NOT NULL DEFAULT ${t1}`,
      );
      await qr.query(
        `ALTER TABLE "${t}" DROP CONSTRAINT IF EXISTS fk_${t}_condominio`,
      );
      await qr.query(
        `ALTER TABLE "${t}" ADD CONSTRAINT fk_${t}_condominio
           FOREIGN KEY (condominio_id) REFERENCES condominios(id) ON DELETE RESTRICT`,
      );
      await qr.query(
        `CREATE INDEX IF NOT EXISTS idx_${t}_condominio ON "${t}" (condominio_id)`,
      );
    }

    // TRANSITORIO (se quita en la fase contract): el backend antiguo crea usuarios sin conocer los
    // condominios. Este trigger les da membresía en el condominio 1 para que no queden bloqueados
    // cuando se despliegue el backend multi-tenant. El super_admin no pertenece a ningún condominio.
    await qr.query(`
      CREATE OR REPLACE FUNCTION sentri_default_membership() RETURNS trigger AS $$
      BEGIN
        IF NEW.rol::text <> 'super_admin' THEN
          INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
          VALUES (NEW.id, ${t1}, TRUE)
          ON CONFLICT (usuario_id, condominio_id) DO NOTHING;
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_default_membership ON usuarios`,
    );
    await qr.query(`CREATE TRIGGER trg_usuarios_default_membership AFTER INSERT ON usuarios
                      FOR EACH ROW EXECUTE FUNCTION sentri_default_membership()`);

    // Índices compuestos para las consultas más frecuentes (listados por condominio y fecha).
    if (await tableExists(qr, 'registros_ingreso')) {
      await qr.query(`CREATE INDEX IF NOT EXISTS idx_registros_cond_fecha
                        ON registros_ingreso (condominio_id, fecha_hora_ingreso DESC)`);
      await qr.query(`CREATE INDEX IF NOT EXISTS idx_registros_cond_delivery_abiertos
                        ON registros_ingreso (condominio_id, fecha_hora_ingreso)
                        WHERE tipo_visita = 'delivery' AND fecha_hora_salida IS NULL`);
    }
    if (await tableExists(qr, 'turnos')) {
      await qr.query(`CREATE INDEX IF NOT EXISTS idx_turnos_cond_guardia_abiertos
                        ON turnos (condominio_id, id_guardia) WHERE observacion_termino IS NULL`);
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    const n = await qr.query(`SELECT count(*)::int AS n FROM condominios`);
    if (n[0].n > 1) {
      throw new Error(
        'Hay más de un condominio: revertir esta migración mezclaría datos de distintos clientes. ' +
          'Restaura el respaldo previo a la migración en lugar de revertir.',
      );
    }
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_usuarios_default_membership ON usuarios`,
    );
    await qr.query(`DROP FUNCTION IF EXISTS sentri_default_membership()`);
    await qr.query(`DROP INDEX IF EXISTS idx_registros_cond_fecha`);
    await qr.query(`DROP INDEX IF EXISTS idx_registros_cond_delivery_abiertos`);
    await qr.query(`DROP INDEX IF EXISTS idx_turnos_cond_guardia_abiertos`);
    for (const t of [...TENANT_TABLES].reverse()) {
      if (
        !(await tableExists(qr, t)) ||
        !(await columnExists(qr, t, 'condominio_id'))
      )
        continue;
      await qr.query(`DROP INDEX IF EXISTS idx_${t}_condominio`);
      await qr.query(
        `ALTER TABLE "${t}" DROP CONSTRAINT IF EXISTS fk_${t}_condominio`,
      );
      await qr.query(`ALTER TABLE "${t}" DROP COLUMN condominio_id`);
    }
  }
}
