import { MigrationInterface, QueryRunner } from 'typeorm';
import { columnExists } from '../helpers/tenant';

/**
 * La casa se identifica solo por su dirección (calle/avenida/pasaje + número de la vivienda,
 * ej. "Los Lirios 123"). Ya no existe un "número de casa" aparte.
 *  - casas.numero deja de ser obligatorio y pierde su índice único (la columna NO se borra, para no
 *    perder datos; la aplicación ya no la usa y se puede eliminar más adelante).
 *  - La dirección pasa a ser única por condominio (sin distinguir mayúsculas). Si hubiera
 *    direcciones repetidas, se crea un índice normal y hay que depurarlas a mano.
 */
export class CasaSoloDireccion1764000000019 implements MigrationInterface {
  name = 'CasaSoloDireccion1764000000019';

  public async up(qr: QueryRunner): Promise<void> {
    // Una instalación nueva no tiene la columna: solo las bases anteriores
    if (await columnExists(qr, 'casas', 'numero')) {
      await qr.query(`ALTER TABLE casas ALTER COLUMN numero DROP NOT NULL`);
    }
    await qr.query(`DROP INDEX IF EXISTS uq_casas_cond_numero`);
    await qr.query(`DROP INDEX IF EXISTS idx_casas_cond_numero`);

    const dup = await qr.query(
      `SELECT 1 FROM casas GROUP BY condominio_id, LOWER(TRIM(direccion)) HAVING count(*) > 1 LIMIT 1`,
    );
    if (dup.length === 0) {
      await qr.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_casas_cond_direccion ON casas (condominio_id, LOWER(TRIM(direccion)))`,
      );
    } else {
      console.warn(
        '[CasaSoloDireccion] Hay casas con la misma dirección en un condominio: ' +
          'se crea el índice NO único idx_casas_cond_direccion. Depúralas y crea uq_casas_cond_direccion a mano.',
      );
      await qr.query(
        `CREATE INDEX IF NOT EXISTS idx_casas_cond_direccion ON casas (condominio_id, LOWER(TRIM(direccion)))`,
      );
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP INDEX IF EXISTS uq_casas_cond_direccion`);
    await qr.query(`DROP INDEX IF EXISTS idx_casas_cond_direccion`);
  }
}
