import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ADITIVA. Historial de asistencia de los guardias por turno (llegadas tardías, salidas anticipadas,
 * ausencias y el compañero responsable). La tabla es de SOLO INSERCIÓN: un trigger rechaza UPDATE y
 * DELETE (el borrado solo se permite en cascada cuando el turno ya no existe), para que nadie pueda
 * reescribir la historia. Los turnos anteriores reciben un registro inicial equivalente.
 */
export class TurnosAsistencia1764000000030 implements MigrationInterface {
  name = 'TurnosAsistencia1764000000030';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS turnos_guardias_eventos (
        id                         SERIAL PRIMARY KEY,
        condominio_id              INT NOT NULL REFERENCES condominios(id) ON DELETE RESTRICT,
        id_turno                   INT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
        id_guardia                 INT NOT NULL REFERENCES guardias(id) ON DELETE CASCADE,
        tipo                       VARCHAR(12) NOT NULL CHECK (tipo IN ('llegada','salida','ausencia')),
        fecha_hora_evento          TIMESTAMP NOT NULL,
        fecha_hora_registro        TIMESTAMP NOT NULL,
        hora_corregida             BOOLEAN NOT NULL DEFAULT FALSE,
        id_responsable             INT REFERENCES guardias(id) ON DELETE SET NULL,
        motivo                     TEXT NOT NULL,
        origen                     VARCHAR(14) NOT NULL
                                   CHECK (origen IN ('inicio_turno','manual','cierre_turno','migracion')),
        registrado_por_rol         VARCHAR(14) NOT NULL
                                   CHECK (registrado_por_rol IN ('guardia','administrador','sistema')),
        registrado_por_usuario_id  INT,
        registrado_por_nombre      VARCHAR(120)
      )
    `);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_turnos_eventos_turno ON turnos_guardias_eventos (id_turno, fecha_hora_evento, id)`,
    );
    await qr.query(
      `CREATE INDEX IF NOT EXISTS idx_turnos_eventos_condominio ON turnos_guardias_eventos (condominio_id)`,
    );

    // Turnos ya existentes: encargado y apoyo llegaron al inicio; los que se cerraron, salieron al cierre.
    await qr.query(`
      INSERT INTO turnos_guardias_eventos
        (condominio_id, id_turno, id_guardia, tipo, fecha_hora_evento, fecha_hora_registro, motivo, origen, registrado_por_rol)
      SELECT t.condominio_id, t.id, g.id_guardia, 'llegada', t.fecha_hora_inicio, t.fecha_hora_inicio,
             'Registro inicial (turno anterior a este control)', 'migracion', 'sistema'
        FROM turnos t
        JOIN (
          SELECT id AS id_turno, id_guardia FROM turnos WHERE id_guardia IS NOT NULL
          UNION
          SELECT id_turno, id_guardia FROM turnos_guardias_apoyo
        ) g ON g.id_turno = t.id
       WHERE NOT EXISTS (SELECT 1 FROM turnos_guardias_eventos e
                          WHERE e.id_turno = t.id AND e.id_guardia = g.id_guardia
                            AND e.tipo = 'llegada' AND e.origen = 'migracion')
    `);
    await qr.query(`
      INSERT INTO turnos_guardias_eventos
        (condominio_id, id_turno, id_guardia, tipo, fecha_hora_evento, fecha_hora_registro, motivo, origen, registrado_por_rol)
      SELECT t.condominio_id, t.id, g.id_guardia, 'salida', t.fecha_hora_termino, t.fecha_hora_termino,
             'Cierre de turno (turno anterior a este control)', 'migracion', 'sistema'
        FROM turnos t
        JOIN (
          SELECT id AS id_turno, id_guardia FROM turnos WHERE id_guardia IS NOT NULL
          UNION
          SELECT id_turno, id_guardia FROM turnos_guardias_apoyo
        ) g ON g.id_turno = t.id
       WHERE t.fecha_hora_termino IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM turnos_guardias_eventos e
                          WHERE e.id_turno = t.id AND e.id_guardia = g.id_guardia
                            AND e.tipo = 'salida' AND e.origen = 'migracion')
    `);

    await qr.query(`
      CREATE OR REPLACE FUNCTION turnos_eventos_solo_insercion() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'El historial de asistencia de turnos no se puede modificar.';
        END IF;
        -- DELETE: solo cuando el turno ya fue eliminado (borrado en cascada).
        IF EXISTS (SELECT 1 FROM turnos WHERE id = OLD.id_turno) THEN
          RAISE EXCEPTION 'El historial de asistencia de turnos no se puede borrar.';
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql
    `);
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_turnos_eventos_inmutable ON turnos_guardias_eventos`,
    );
    await qr.query(`
      CREATE TRIGGER trg_turnos_eventos_inmutable
        BEFORE UPDATE OR DELETE ON turnos_guardias_eventos
        FOR EACH ROW EXECUTE FUNCTION turnos_eventos_solo_insercion()
    `);
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(
      `DROP TRIGGER IF EXISTS trg_turnos_eventos_inmutable ON turnos_guardias_eventos`,
    );
    await qr.query(`DROP FUNCTION IF EXISTS turnos_eventos_solo_insercion()`);
    await qr.query(`DROP TABLE IF EXISTS turnos_guardias_eventos`);
  }
}
