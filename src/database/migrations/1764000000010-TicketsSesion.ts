import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tickets de sesión: el administrador emite un ticket (código de un solo uso) para que un
 * locatario (residente) o un guardia active su sesión y defina su propia contraseña.
 *
 *  - Se guarda solo el HASH (sha256) del código; el código en claro se muestra una única vez.
 *  - Un residente / guardia solo puede tener UN ticket pendiente a la vez.
 *  - Los triggers de integridad multi-tenant (migración 005) impiden tickets entre condominios.
 */
export class TicketsSesion1764000000010 implements MigrationInterface {
  name = 'TicketsSesion1764000000010';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS tickets_sesion (
        id             SERIAL PRIMARY KEY,
        condominio_id  INT NOT NULL REFERENCES condominios(id) ON DELETE CASCADE,
        tipo           VARCHAR(10) NOT NULL CHECK (tipo IN ('locatario','guardia')),
        id_residente   INT NULL REFERENCES residentes(id) ON DELETE CASCADE,
        id_guardia     INT NULL REFERENCES guardias(id)   ON DELETE CASCADE,
        codigo_hash    VARCHAR(64) NOT NULL UNIQUE,
        codigo_sufijo  VARCHAR(4)  NOT NULL,
        estado         VARCHAR(10) NOT NULL DEFAULT 'pendiente'
                         CHECK (estado IN ('pendiente','usado','revocado')),
        expira_en      TIMESTAMPTZ NOT NULL,
        usado_en       TIMESTAMPTZ NULL,
        id_usuario     INT NULL REFERENCES usuarios(id) ON DELETE SET NULL,
        creado_por     INT NULL REFERENCES usuarios(id) ON DELETE SET NULL,
        fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT ck_ticket_destino CHECK (
          (tipo = 'locatario' AND id_residente IS NOT NULL AND id_guardia IS NULL) OR
          (tipo = 'guardia'   AND id_guardia   IS NOT NULL AND id_residente IS NULL)
        )
      )`);

    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_pendiente_residente
        ON tickets_sesion (id_residente) WHERE estado = 'pendiente' AND id_residente IS NOT NULL`);
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_pendiente_guardia
        ON tickets_sesion (id_guardia) WHERE estado = 'pendiente' AND id_guardia IS NOT NULL`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_tickets_sesion_condominio ON tickets_sesion (condominio_id, estado)`);

    // Integridad multi-tenant (funciones creadas en la migración 1764000000005)
    const fn = await qr.query(
      `SELECT to_regproc('sentri_check_same_condominio') AS f`,
    );
    if (fn[0]?.f) {
      for (const [fk, parent] of [
        ['id_residente', 'residentes'],
        ['id_guardia', 'guardias'],
      ]) {
        await qr.query(
          `DROP TRIGGER IF EXISTS trg_tenant_tickets_sesion_${fk} ON tickets_sesion`,
        );
        await qr.query(`
          CREATE TRIGGER trg_tenant_tickets_sesion_${fk}
          BEFORE INSERT OR UPDATE OF ${fk}, condominio_id ON tickets_sesion
          FOR EACH ROW EXECUTE FUNCTION sentri_check_same_condominio('${fk}', '${parent}')`);
      }
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS tickets_sesion`);
  }
}
