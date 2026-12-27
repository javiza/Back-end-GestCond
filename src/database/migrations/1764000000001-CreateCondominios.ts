import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Crea el modelo base multi-tenant:
 *  - condominios: cada cliente de REGISTERIA.
 *  - usuario_condominio: pertenencia de usuarios a condominios (N:M).
 *    Regla de negocio: locatario/guardia pertenecen a 1; un administrador puede tener varios.
 *    (La regla "1 solo" para locatario/guardia la valida el backend; el modelo ya permite N.)
 *  - usuarios.token_version: permite revocar todos los JWT de un usuario.
 * Inserta el condominio actual como tenant #1 y asocia a él todos los usuarios existentes.
 *
 * Variables opcionales: SENTRI_TENANT1_NAME, SENTRI_TENANT1_SLUG.
 */
export class CreateCondominios1764000000001 implements MigrationInterface {
  name = 'CreateCondominios1764000000001';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS condominios (
        id                  SERIAL PRIMARY KEY,
        nombre              VARCHAR(150) NOT NULL,
        slug                VARCHAR(60)  NOT NULL UNIQUE
                            CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
        direccion           VARCHAR(200),
        pais                CHAR(2)      NOT NULL DEFAULT 'CL',
        zona_horaria        VARCHAR(50)  NOT NULL DEFAULT 'America/Santiago',
        contacto_nombre     VARCHAR(100),
        contacto_email      VARCHAR(100),
        contacto_telefono   VARCHAR(20),
        estado              VARCHAR(20)  NOT NULL DEFAULT 'ACTIVO'
                            CHECK (estado IN ('ACTIVO','SUSPENDIDO','INACTIVO')),
        configuracion       JSONB        NOT NULL DEFAULT '{}'::jsonb,
        fecha_creacion      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fecha_actualizacion TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);

    const nombre = process.env.SENTRI_TENANT1_NAME || 'Condominio Principal';
    const slug = process.env.SENTRI_TENANT1_SLUG || 'principal';
    await qr.query(
      `INSERT INTO condominios (nombre, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING`,
      [nombre, slug],
    );

    await qr.query(`
      CREATE TABLE IF NOT EXISTS usuario_condominio (
        id            SERIAL PRIMARY KEY,
        usuario_id    INT NOT NULL REFERENCES usuarios(id)    ON DELETE CASCADE,
        condominio_id INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        es_principal  BOOLEAN   NOT NULL DEFAULT FALSE,
        activo        BOOLEAN   NOT NULL DEFAULT TRUE,
        fecha_creacion TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_usuario_condominio UNIQUE (usuario_id, condominio_id)
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_uc_condominio ON usuario_condominio (condominio_id)`,
    );
    // un usuario tiene como máximo UN condominio principal (el que se abre por defecto al iniciar sesión)
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_uc_principal ON usuario_condominio (usuario_id) WHERE es_principal`,
    );

    // Todos los usuarios actuales pertenecen al condominio actual.
    await qr.query(`
      INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
      SELECT u.id, (SELECT id FROM condominios ORDER BY id LIMIT 1), TRUE FROM usuarios u
      ON CONFLICT (usuario_id, condominio_id) DO NOTHING`);

    await qr.query(
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`ALTER TABLE usuarios DROP COLUMN IF EXISTS token_version`);
    await qr.query(`DROP TABLE IF EXISTS usuario_condominio`);
    await qr.query(`DROP TABLE IF EXISTS condominios`);
  }
}
