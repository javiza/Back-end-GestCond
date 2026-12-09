import { MigrationInterface, QueryRunner } from 'typeorm';
import { firstCondominioId } from '../helpers/tenant';

/**
 * Modelo comercial (sin pasarela de pagos todavía).
 *  - planes: catálogo configurable. Los límites viven en `limites` (JSONB), no en el código.
 *  - suscripciones: ESTADO COMERCIAL del condominio (distinto de condominios.estado, que es el
 *    estado OPERATIVO). Estados: TRIAL, ACTIVE, PAST_DUE, SUSPENDED, CANCELLED, EXPIRED.
 *  - pagos: historial de cobros y documentos tributarios (campos del proveedor, nullable).
 *
 * Los precios y límites de los 3 planes quedan SIN definir (NULL / {}): son decisiones
 * comerciales tuyas. El condominio actual queda con una suscripción ACTIVE sin vencimiento
 * para no cortarle el servicio; ajústala a su plan real.
 */
export class PlanesSuscripciones1764000000007 implements MigrationInterface {
  name = 'PlanesSuscripciones1764000000007';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS planes (
        id                SERIAL PRIMARY KEY,
        codigo            VARCHAR(40)  NOT NULL UNIQUE,
        nombre            VARCHAR(100) NOT NULL,
        descripcion       TEXT,
        precio_mensual    NUMERIC(12,2),
        moneda            CHAR(3) NOT NULL DEFAULT 'CLP',
        limites           JSONB   NOT NULL DEFAULT '{}'::jsonb,
        activo            BOOLEAN NOT NULL DEFAULT TRUE,
        fecha_creacion    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(`
      INSERT INTO planes (codigo, nombre) VALUES
        ('ESENCIAL', 'Esencial'),
        ('PROFESIONAL', 'Profesional'),
        ('ADMIN_PLUS', 'Administración Plus')
      ON CONFLICT (codigo) DO NOTHING`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS suscripciones (
        id                SERIAL PRIMARY KEY,
        condominio_id     INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        plan_id           INT NOT NULL REFERENCES planes(id),
        estado            VARCHAR(20) NOT NULL DEFAULT 'TRIAL'
                          CHECK (estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED','CANCELLED','EXPIRED')),
        inicio            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fin_trial         TIMESTAMP,
        periodo_actual_inicio TIMESTAMP,
        periodo_actual_fin    TIMESTAMP,
        proximo_cobro     TIMESTAMP,
        cancelada_en      TIMESTAMP,
        limites_override  JSONB NOT NULL DEFAULT '{}'::jsonb,
        proveedor_pago    VARCHAR(40),
        referencia_proveedor VARCHAR(120),
        fecha_creacion    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fecha_actualizacion TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    // una sola suscripción vigente por condominio
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_suscripcion_vigente
        ON suscripciones (condominio_id) WHERE estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_suscripciones_estado ON suscripciones (estado, proximo_cobro)`,
    );

    await qr.query(`
      CREATE TABLE IF NOT EXISTS pagos (
        id                SERIAL PRIMARY KEY,
        suscripcion_id    INT NOT NULL REFERENCES suscripciones(id) ON DELETE RESTRICT,
        condominio_id     INT NOT NULL REFERENCES condominios(id)   ON DELETE RESTRICT,
        monto             NUMERIC(12,2) NOT NULL CHECK (monto >= 0),
        moneda            CHAR(3) NOT NULL DEFAULT 'CLP',
        estado            VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE'
                          CHECK (estado IN ('PENDIENTE','PAGADO','FALLIDO','REEMBOLSADO','ANULADO')),
        periodo_desde     DATE,
        periodo_hasta     DATE,
        proveedor         VARCHAR(40),
        referencia_externa VARCHAR(120),
        tipo_documento    VARCHAR(30),
        folio_documento   VARCHAR(40),
        fecha_pago        TIMESTAMP,
        fecha_creacion    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_pagos_cond ON pagos (condominio_id, fecha_creacion DESC)`,
    );
    await qr.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_ref ON pagos (proveedor, referencia_externa)
                      WHERE referencia_externa IS NOT NULL`);

    const t1 = await firstCondominioId(qr);
    await qr.query(
      `INSERT INTO suscripciones (condominio_id, plan_id, estado)
       SELECT $1, (SELECT id FROM planes WHERE codigo = 'PROFESIONAL'), 'ACTIVE'
        WHERE NOT EXISTS (SELECT 1 FROM suscripciones WHERE condominio_id = $1)`,
      [t1],
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS pagos`);
    await qr.query(`DROP TABLE IF EXISTS suscripciones`);
    await qr.query(`DROP TABLE IF EXISTS planes`);
  }
}
