import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cobro de la suscripción (prueba de 14 días + $39.990 mensual) con pasarela Flow.
 * 100 % ADITIVA: solo agrega columnas con DEFAULT y una tabla nueva.
 *
 *  - planes.precio_mensual: se fija en 39990 SOLO si estaba sin definir (NULL) en el plan ESENCIAL.
 *  - suscripciones: datos de la tarjeta inscrita (solo marca y últimos 4; el número NUNCA llega a
 *    nuestros servidores, lo guarda Flow), modalidad elegida al registrarse y control de cobros.
 *  - proximo_intento_cobro: única fecha que mira el cron (fin de prueba, fin de periodo o reintento).
 *    Las suscripciones existentes quedan en NULL => el cron nunca las cobra (siguen exentas).
 *  - tarjeta_inscripciones: token de inscripción de Flow <-> condominio (el retorno de Flow es público).
 */
export class CobroSuscripcion1764000000015 implements MigrationInterface {
  name = 'CobroSuscripcion1764000000015';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `UPDATE planes SET precio_mensual = 39990 WHERE codigo = 'ESENCIAL' AND precio_mensual IS NULL`,
    );

    await qr.query(`
      ALTER TABLE suscripciones
        ADD COLUMN IF NOT EXISTS modalidad_registro     VARCHAR(20) NOT NULL DEFAULT 'TRIAL',
        ADD COLUMN IF NOT EXISTS proveedor_cliente_id   VARCHAR(80),
        ADD COLUMN IF NOT EXISTS tarjeta_marca          VARCHAR(30),
        ADD COLUMN IF NOT EXISTS tarjeta_ultimos4       VARCHAR(4),
        ADD COLUMN IF NOT EXISTS tarjeta_registrada_en  TIMESTAMP,
        ADD COLUMN IF NOT EXISTS intentos_cobro         INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS proximo_intento_cobro  TIMESTAMP,
        ADD COLUMN IF NOT EXISTS cancelar_al_fin_periodo BOOLEAN NOT NULL DEFAULT FALSE`);
    await qr.query(`
      ALTER TABLE suscripciones
        DROP CONSTRAINT IF EXISTS chk_suscripciones_modalidad`);
    await qr.query(`
      ALTER TABLE suscripciones
        ADD CONSTRAINT chk_suscripciones_modalidad
        CHECK (modalidad_registro IN ('TRIAL','PAGAR_AHORA'))`);
    await qr.query(`
      CREATE INDEX IF NOT EXISTS idx_suscripciones_cobro
        ON suscripciones (proximo_intento_cobro) WHERE proximo_intento_cobro IS NOT NULL`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS tarjeta_inscripciones (
        id              SERIAL PRIMARY KEY,
        suscripcion_id  INT NOT NULL REFERENCES suscripciones(id) ON DELETE CASCADE,
        condominio_id   INT NOT NULL REFERENCES condominios(id)   ON DELETE CASCADE,
        token           VARCHAR(120) NOT NULL UNIQUE,
        estado          VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE'
                        CHECK (estado IN ('PENDIENTE','OK','FALLIDA')),
        creada_en       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        resuelta_en     TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_tarjeta_insc_susc ON tarjeta_inscripciones (suscripcion_id)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS tarjeta_inscripciones`);
    await qr.query(`DROP INDEX IF EXISTS idx_suscripciones_cobro`);
    await qr.query(
      `ALTER TABLE suscripciones DROP CONSTRAINT IF EXISTS chk_suscripciones_modalidad`,
    );
    await qr.query(`
      ALTER TABLE suscripciones
        DROP COLUMN IF EXISTS cancelar_al_fin_periodo,
        DROP COLUMN IF EXISTS proximo_intento_cobro,
        DROP COLUMN IF EXISTS intentos_cobro,
        DROP COLUMN IF EXISTS tarjeta_registrada_en,
        DROP COLUMN IF EXISTS tarjeta_ultimos4,
        DROP COLUMN IF EXISTS tarjeta_marca,
        DROP COLUMN IF EXISTS proveedor_cliente_id,
        DROP COLUMN IF EXISTS modalidad_registro`);
  }
}
