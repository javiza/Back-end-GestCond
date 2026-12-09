import { MigrationInterface, QueryRunner } from 'typeorm';
import { tableExists } from '../helpers/tenant';

/**
 * Procedimientos de contingencia de acceso, por condominio. 100 % ADITIVA:
 * solo crea tablas nuevas y agrega 1 columna con DEFAULT a guardias; no toca ni borra datos.
 *
 *  - condominio_acceso_config: una fila por condominio (UNIQUE). Se rellena para los condominios
 *    existentes con valores por defecto que NO cambian el comportamiento actual
 *    (exigir_autorizacion_previa = FALSE).
 *  - casa_contactos: responsable principal / segundo responsable por casa.
 *  - solicitudes_acceso: una solicitud por visita que requiere autorización.
 *  - solicitud_acceso_eventos: bitácora INMUTABLE (trigger bloquea UPDATE/DELETE).
 *  - solicitud_acceso_notificaciones: envíos de WhatsApp y su estado.
 *  - guardias.puede_autorizar_excepciones: permiso explícito (por defecto NO).
 * Aislamiento: FK compuestas (id, condominio_id) y el trigger sentri_check_same_condominio (005).
 */
export class ContingenciaAccesoPorCondominio1764000000014
  implements MigrationInterface
{
  name = 'ContingenciaAccesoPorCondominio1764000000014';

  public async up(qr: QueryRunner): Promise<void> {
    if (!(await tableExists(qr, 'condominios'))) {
      throw new Error('Falta la tabla condominios (migración 001).');
    }

    await qr.query(`
      CREATE TABLE IF NOT EXISTS condominio_acceso_config (
        condominio_id               INT PRIMARY KEY REFERENCES condominios(id) ON DELETE CASCADE,
        usar_whatsapp               BOOLEAN NOT NULL DEFAULT TRUE,
        usar_llamada                BOOLEAN NOT NULL DEFAULT TRUE,
        espera_whatsapp_seg         INT NOT NULL DEFAULT 120 CHECK (espera_whatsapp_seg BETWEEN 15 AND 3600),
        espera_llamada_seg          INT NOT NULL DEFAULT 120 CHECK (espera_llamada_seg BETWEEN 15 AND 3600),
        usa_segundo_responsable     BOOLEAN NOT NULL DEFAULT FALSE,
        accion_sin_respuesta        VARCHAR(30) NOT NULL DEFAULT 'DENEGAR'
          CHECK (accion_sin_respuesta IN ('DENEGAR','ESCALAR_ADMIN','EXCEPCION_GUARDIA')),
        tratamiento_rechazo         VARCHAR(30) NOT NULL DEFAULT 'DENEGAR'
          CHECK (tratamiento_rechazo IN ('DENEGAR','DENEGAR_NOTIFICAR_ADMIN')),
        exigir_autorizacion_previa  BOOLEAN NOT NULL DEFAULT FALSE,
        tipos_exigidos              TEXT[] NOT NULL DEFAULT ARRAY['visita','delivery'],
        emergencia_habilitada       BOOLEAN NOT NULL DEFAULT FALSE,
        emergencia_ingreso_inmediato BOOLEAN NOT NULL DEFAULT FALSE,
        emergencia_instrucciones    TEXT NULL,
        emergencia_contactos        JSONB NOT NULL DEFAULT '[]'::jsonb,
        instrucciones_guardia       TEXT NULL,
        version                     INT NOT NULL DEFAULT 1,
        actualizado_por             INT NULL,
        actualizado_en              TIMESTAMPTZ NOT NULL DEFAULT now(),
        creado_en                   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await qr.query(`
      INSERT INTO condominio_acceso_config (condominio_id)
      SELECT id FROM condominios ON CONFLICT (condominio_id) DO NOTHING`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS casa_contactos (
        id            SERIAL PRIMARY KEY,
        condominio_id INT NOT NULL REFERENCES condominios(id),
        id_casa       INT NOT NULL REFERENCES casas(id) ON DELETE CASCADE,
        id_residente  INT NULL REFERENCES residentes(id) ON DELETE SET NULL,
        nombre        VARCHAR(100) NOT NULL,
        telefono      VARCHAR(20) NOT NULL CHECK (telefono ~ '^\\+[1-9][0-9]{7,14}$'),
        rol           VARCHAR(10) NOT NULL CHECK (rol IN ('PRINCIPAL','SEGUNDO')),
        activo        BOOLEAN NOT NULL DEFAULT TRUE,
        creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await qr.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_casa_contactos_activo_rol
        ON casa_contactos (id_casa, rol) WHERE activo`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_casa_contactos_cond ON casa_contactos (condominio_id, id_casa)`,
    );
    for (const [fk, parent] of [
      ['id_casa', 'casas'],
      ['id_residente', 'residentes'],
    ]) {
      await qr.query(
        `DROP TRIGGER IF EXISTS trg_tenant_casa_contactos_${fk} ON casa_contactos`,
      );
      await qr.query(`
        CREATE TRIGGER trg_tenant_casa_contactos_${fk}
          BEFORE INSERT OR UPDATE ON casa_contactos
          FOR EACH ROW EXECUTE FUNCTION sentri_check_same_condominio('${fk}','${parent}')`);
    }

    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitudes_acceso (
        id                       SERIAL PRIMARY KEY,
        condominio_id            INT NOT NULL REFERENCES condominios(id),
        id_casa                  INT NULL REFERENCES casas(id) ON DELETE SET NULL,
        lugar_destino            VARCHAR(100) NOT NULL,
        tipo_visita              VARCHAR(20) NOT NULL CHECK (tipo_visita IN ('visita','delivery','trabajador')),
        nombre_visita            VARCHAR(100) NULL,
        rut                      VARCHAR(12) NULL,
        patente                  VARCHAR(10) NULL,
        tipo_vehiculo            VARCHAR(20) NULL,
        id_autorizacion_qr       INT NULL REFERENCES autorizacion_qr(id) ON DELETE SET NULL,
        es_emergencia            BOOLEAN NOT NULL DEFAULT FALSE,
        motivo_emergencia        TEXT NULL,
        estado                   VARCHAR(20) NOT NULL
          CHECK (estado IN ('PENDIENTE','AUTORIZADA','RECHAZADA','SIN_RESPUESTA','EXCEPCION','DENEGADA','INGRESADA','CANCELADA')),
        plan                     JSONB NOT NULL DEFAULT '[]'::jsonb,
        paso_actual              INT NOT NULL DEFAULT 0,
        paso_iniciado_en         TIMESTAMPTZ NOT NULL DEFAULT now(),
        config_snapshot          JSONB NOT NULL DEFAULT '{}'::jsonb,
        alerta_admin             BOOLEAN NOT NULL DEFAULT FALSE,
        via_autorizacion         VARCHAR(25) NULL,
        autorizado_por_texto     VARCHAR(100) NULL,
        decidido_por_usuario_id  INT NULL REFERENCES usuarios(id) ON DELETE SET NULL,
        decidido_por_rol         VARCHAR(20) NULL,
        decision_motivo          TEXT NULL,
        decidido_en              TIMESTAMPTZ NULL,
        id_guardia               INT NULL REFERENCES guardias(id) ON DELETE SET NULL,
        guardia_nombre           VARCHAR(100) NULL,
        id_registro_ingreso      INT NULL REFERENCES registros_ingreso(id) ON DELETE SET NULL,
        creado_en                TIMESTAMPTZ NOT NULL DEFAULT now(),
        actualizado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (id, condominio_id)
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_solicitudes_acceso_cond_estado ON solicitudes_acceso (condominio_id, estado, creado_en DESC)`,
    );
    for (const [fk, parent] of [
      ['id_casa', 'casas'],
      ['id_guardia', 'guardias'],
      ['id_autorizacion_qr', 'autorizacion_qr'],
      ['id_registro_ingreso', 'registros_ingreso'],
    ]) {
      await qr.query(
        `DROP TRIGGER IF EXISTS trg_tenant_solicitudes_acceso_${fk} ON solicitudes_acceso`,
      );
      await qr.query(`
        CREATE TRIGGER trg_tenant_solicitudes_acceso_${fk}
          BEFORE INSERT OR UPDATE ON solicitudes_acceso
          FOR EACH ROW EXECUTE FUNCTION sentri_check_same_condominio('${fk}','${parent}')`);
    }

    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitud_acceso_eventos (
        id                BIGSERIAL PRIMARY KEY,
        condominio_id     INT NOT NULL,
        id_solicitud      INT NOT NULL,
        tipo              VARCHAR(40) NOT NULL,
        actor_tipo        VARCHAR(20) NOT NULL
          CHECK (actor_tipo IN ('SISTEMA','GUARDIA','ADMINISTRADOR','RESPONSABLE','PROVEEDOR')),
        actor_usuario_id  INT NULL,
        actor_nombre      VARCHAR(100) NULL,
        motivo            TEXT NULL,
        detalle           JSONB NULL,
        fecha             TIMESTAMPTZ NOT NULL DEFAULT now(),
        FOREIGN KEY (id_solicitud, condominio_id)
          REFERENCES solicitudes_acceso (id, condominio_id) ON DELETE CASCADE
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_sol_eventos_sol ON solicitud_acceso_eventos (condominio_id, id_solicitud, fecha)`,
    );
    await qr.query(`
      CREATE OR REPLACE FUNCTION sentri_eventos_acceso_inmutables() RETURNS trigger AS $$
      BEGIN
        -- el borrado en cascada de la solicitud (pg_trigger_depth > 0 desde la FK) sí se permite
        IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'La bitácora de acceso es inmutable (% sobre solicitud_acceso_eventos)', TG_OP
          USING ERRCODE = 'integrity_constraint_violation';
      END $$ LANGUAGE plpgsql`);
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_eventos_acceso_inmutables ON solicitud_acceso_eventos`,
    );
    await qr.query(`
      CREATE TRIGGER trg_eventos_acceso_inmutables
        BEFORE UPDATE OR DELETE ON solicitud_acceso_eventos
        FOR EACH ROW EXECUTE FUNCTION sentri_eventos_acceso_inmutables()`);

    await qr.query(`
      CREATE TABLE IF NOT EXISTS solicitud_acceso_notificaciones (
        id                 SERIAL PRIMARY KEY,
        condominio_id      INT NOT NULL,
        id_solicitud       INT NOT NULL,
        destinatario       VARCHAR(10) NOT NULL CHECK (destinatario IN ('PRINCIPAL','SEGUNDO')),
        nombre_destinatario VARCHAR(100) NULL,
        canal              VARCHAR(10) NOT NULL DEFAULT 'WHATSAPP',
        telefono           VARCHAR(20) NOT NULL,
        token_hash         CHAR(64) NOT NULL,
        proveedor_msg_id   VARCHAR(120) NULL,
        estado             VARCHAR(15) NOT NULL DEFAULT 'GENERADA'
          CHECK (estado IN ('GENERADA','ENVIADA','ENTREGADA','FALLIDA','RESPONDIDA')),
        informativa        BOOLEAN NOT NULL DEFAULT FALSE,
        error              TEXT NULL,
        creado_en          TIMESTAMPTZ NOT NULL DEFAULT now(),
        actualizado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
        FOREIGN KEY (id_solicitud, condominio_id)
          REFERENCES solicitudes_acceso (id, condominio_id) ON DELETE CASCADE
      )`);
    await qr.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_sol_notif_token ON solicitud_acceso_notificaciones (token_hash)`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_sol_notif_msg ON solicitud_acceso_notificaciones (proveedor_msg_id)`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_sol_notif_sol ON solicitud_acceso_notificaciones (condominio_id, id_solicitud)`,
    );

    await qr.query(
      `ALTER TABLE guardias ADD COLUMN IF NOT EXISTS puede_autorizar_excepciones BOOLEAN NOT NULL DEFAULT FALSE`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE guardias DROP COLUMN IF EXISTS puede_autorizar_excepciones`,
    );
    await qr.query(`DROP TABLE IF EXISTS solicitud_acceso_notificaciones`);
    await qr.query(`DROP TABLE IF EXISTS solicitud_acceso_eventos`);
    await qr.query(
      `DROP FUNCTION IF EXISTS sentri_eventos_acceso_inmutables()`,
    );
    await qr.query(`DROP TABLE IF EXISTS solicitudes_acceso`);
    await qr.query(`DROP TABLE IF EXISTS casa_contactos`);
    await qr.query(`DROP TABLE IF EXISTS condominio_acceso_config`);
  }
}
