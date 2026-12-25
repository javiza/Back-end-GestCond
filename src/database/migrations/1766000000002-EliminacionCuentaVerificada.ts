import { MigrationInterface, QueryRunner } from 'typeorm';

/** Verificación por correo, estado de transferencia y evidencia de eliminación individual. */
export class EliminacionCuentaVerificada1766000000002
  implements MigrationInterface
{
  name = 'EliminacionCuentaVerificada1766000000002';

  async up(qr: QueryRunner): Promise<void> {
    await qr.query(
      `ALTER TABLE solicitudes_eliminacion_cuenta ALTER COLUMN nombre DROP NOT NULL`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_eliminacion_cuenta ALTER COLUMN email DROP NOT NULL`,
    );
    await qr.query(
      `ALTER TABLE solicitudes_eliminacion_cuenta DROP CONSTRAINT IF EXISTS solicitudes_eliminacion_cuenta_estado_check`,
    );
    await qr.query(`ALTER TABLE solicitudes_eliminacion_cuenta ADD CONSTRAINT solicitudes_eliminacion_cuenta_estado_check
      CHECK (estado IN ('RECIBIDA','EN_VERIFICACION','PENDIENTE_TRANSFERENCIA','EN_PROCESO','RESUELTA','RECHAZADA'))`);
    await qr.query(`ALTER TABLE solicitudes_eliminacion_cuenta
      ADD COLUMN IF NOT EXISTS codigo_hash VARCHAR(64),
      ADD COLUMN IF NOT EXISTS codigo_expira_en TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS intentos_codigo INT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS verificada_en TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS evidencia JSONB`);
    await qr.query(`CREATE INDEX IF NOT EXISTS idx_solicitudes_eliminacion_estado_fecha
      ON solicitudes_eliminacion_cuenta (estado, fecha_recepcion DESC)`);
    // Las bitácoras siguen siendo inmutables salvo una operación estricta de anonimización.
    await qr.query(`CREATE OR REPLACE FUNCTION sentri_eventos_acceso_inmutables() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
        IF TG_OP = 'UPDATE'
          AND OLD.actor_usuario_id IS NOT NULL
          AND NEW.actor_usuario_id IS NULL
          AND NEW.actor_nombre = 'Usuario eliminado'
          AND ROW(NEW.id, NEW.condominio_id, NEW.id_solicitud, NEW.tipo, NEW.actor_tipo, NEW.motivo, NEW.detalle, NEW.fecha)
              IS NOT DISTINCT FROM
              ROW(OLD.id, OLD.condominio_id, OLD.id_solicitud, OLD.tipo, OLD.actor_tipo, OLD.motivo, OLD.detalle, OLD.fecha)
        THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'La bitácora de acceso es inmutable salvo anonimización de identidad (% sobre solicitud_acceso_eventos)', TG_OP
          USING ERRCODE = 'integrity_constraint_violation';
      END $$ LANGUAGE plpgsql`);
    await qr.query(`CREATE OR REPLACE FUNCTION turnos_eventos_solo_insercion() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'UPDATE'
          AND OLD.registrado_por_usuario_id IS NOT NULL
          AND NEW.registrado_por_usuario_id IS NULL
          AND NEW.registrado_por_nombre = 'Usuario eliminado'
          AND ROW(NEW.id, NEW.condominio_id, NEW.id_turno, NEW.id_guardia, NEW.tipo, NEW.fecha_hora_evento,
                  NEW.fecha_hora_registro, NEW.hora_corregida, NEW.id_responsable, NEW.motivo, NEW.origen, NEW.registrado_por_rol)
              IS NOT DISTINCT FROM
              ROW(OLD.id, OLD.condominio_id, OLD.id_turno, OLD.id_guardia, OLD.tipo, OLD.fecha_hora_evento,
                  OLD.fecha_hora_registro, OLD.hora_corregida, OLD.id_responsable, OLD.motivo, OLD.origen, OLD.registrado_por_rol)
        THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'El historial de asistencia de turnos no se puede modificar.';
        END IF;
        IF EXISTS (SELECT 1 FROM turnos WHERE id = OLD.id_turno) THEN
          RAISE EXCEPTION 'El historial de asistencia de turnos no se puede borrar.';
        END IF;
        RETURN OLD;
      END; $$ LANGUAGE plpgsql`);
  }

  async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `DROP INDEX IF EXISTS idx_solicitudes_eliminacion_estado_fecha`,
    );
    await qr.query(`ALTER TABLE solicitudes_eliminacion_cuenta
      DROP COLUMN IF EXISTS codigo_hash,
      DROP COLUMN IF EXISTS codigo_expira_en,
      DROP COLUMN IF EXISTS intentos_codigo,
      DROP COLUMN IF EXISTS verificada_en,
      DROP COLUMN IF EXISTS evidencia`);
    await qr.query(
      `ALTER TABLE solicitudes_eliminacion_cuenta DROP CONSTRAINT IF EXISTS solicitudes_eliminacion_cuenta_estado_check`,
    );
    await qr.query(`ALTER TABLE solicitudes_eliminacion_cuenta ADD CONSTRAINT solicitudes_eliminacion_cuenta_estado_check
      CHECK (estado IN ('RECIBIDA','EN_VERIFICACION','EN_PROCESO','RESUELTA','RECHAZADA'))`);
    await qr.query(`CREATE OR REPLACE FUNCTION sentri_eventos_acceso_inmutables() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'La bitácora de acceso es inmutable (% sobre solicitud_acceso_eventos)', TG_OP
          USING ERRCODE = 'integrity_constraint_violation';
      END $$ LANGUAGE plpgsql`);
    await qr.query(`CREATE OR REPLACE FUNCTION turnos_eventos_solo_insercion() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'El historial de asistencia de turnos no se puede modificar.'; END IF;
        IF EXISTS (SELECT 1 FROM turnos WHERE id = OLD.id_turno) THEN
          RAISE EXCEPTION 'El historial de asistencia de turnos no se puede borrar.';
        END IF;
        RETURN OLD;
      END; $$ LANGUAGE plpgsql`);
    // Los datos personales pueden haber sido anonimizados; no se vuelven NOT NULL para evitar pérdida de evidencia.
  }
}
