import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DIAS_RETENCION_DATOS } from './suscripcion.logic';
import { SuscripcionService } from './suscripcion.service';

interface Fk {
  hija: string;
  padre: string;
  col_hija: string;
  col_padre: string;
}

const MAX_PASADAS = 12;
const LOCK_CLASE = 7311;

const codigoError = (e: any): string =>
  String(e?.code ?? e?.driverError?.code ?? '');

/**
 * Borrado DEFINITIVO de todos los datos de un condominio que no regularizó su pago dentro del plazo
 * de retención (SUSCRIPCION_DIAS_RETENCION, 14 días desde el corte de acceso).
 *
 * No depende de una lista de tablas escrita a mano: descubre en el catálogo de Postgres todas las
 * tablas con `condominio_id` y, siguiendo las claves foráneas, también las tablas hijas que no lo
 * tienen (familiares de un residente, acompañantes, etc.). Así una tabla nueva queda cubierta sola.
 * Todo ocurre en UNA transacción: o se borra el condominio completo o no se borra nada.
 */
@Injectable()
export class PurgaDatosService {
  private readonly logger = new Logger(PurgaDatosService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly suscripcion: SuscripcionService,
  ) {}

  /**
   * Solo se purga con la pasarela de pago configurada (si no hay cómo pagar, no se borra a nadie)
   * y mientras SUSCRIPCION_PURGA_ACTIVA no sea 'false' (interruptor de emergencia).
   */
  get activa(): boolean {
    return (
      process.env.SUSCRIPCION_PURGA_ACTIVA !== 'false' &&
      this.suscripcion.cobrosHabilitados
    );
  }

  async purgarVencidos(limite = 5): Promise<number> {
    if (!this.activa) return 0;
    const candidatos = await this.suscripcion.condominiosParaPurgar(limite);
    let n = 0;
    for (const c of candidatos) {
      try {
        if (await this.purgarCondominio(c.condominio_id)) n++;
      } catch (e) {
        this.logger.error(
          `No se pudo purgar el condominio ${c.condominio_id}: ${(e as Error).message}`,
        );
      }
    }
    if (n) void this.refrescarAnalitica();
    return n;
  }

  /** Devuelve true si se eliminó. Vuelve a comprobar el plazo dentro de la transacción. */
  async purgarCondominio(condominioId: number): Promise<boolean> {
    const id = Number(condominioId);
    if (!Number.isInteger(id) || id <= 0)
      throw new Error('condominio inválido');

    const resumen: Record<string, number> = {};
    const eliminado = await this.dataSource.transaction(async (em) => {
      const [{ ok }] = await em.query(
        `SELECT pg_try_advisory_xact_lock($1, $2) AS ok`,
        [LOCK_CLASE, id],
      );
      if (!ok) return false; // otra instancia ya lo está purgando

      // Revalidación dentro de la transacción: sigue sin pagar y el plazo se cumplió.
      const vigente = await em.query(
        `SELECT 1 FROM (
           SELECT DISTINCT ON (condominio_id) estado, acceso_cortado_en
             FROM suscripciones WHERE condominio_id = $1
            ORDER BY condominio_id,
                     (estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')) DESC, id DESC
         ) u
          WHERE u.estado IN ('SUSPENDED','EXPIRED','CANCELLED','PAST_DUE')
            AND u.acceso_cortado_en IS NOT NULL
            AND u.acceso_cortado_en <= NOW() - make_interval(days => $2::int)`,
        [id, DIAS_RETENCION_DATOS],
      );
      if (!vigente.length) return false;

      await this.borrarTodo(em, id, resumen);
      return true;
    });

    if (eliminado) {
      this.suscripcion.invalidar(id);
      this.logger.warn(
        `Condominio #${id} eliminado por falta de pago (${DIAS_RETENCION_DATOS} días de retención cumplidos). ` +
          `Filas borradas: ${JSON.stringify(resumen)}`,
      );
    }
    return eliminado;
  }

  // ------------------------------------------------------------------------------------------

  private async borrarTodo(
    em: EntityManager,
    id: number,
    resumen: Record<string, number>,
  ) {
    // Usuarios que solo existen en este condominio (se borran con él). El id viene validado como entero.
    await em.query(`
      CREATE TEMP TABLE _purga_usuarios ON COMMIT DROP AS
      SELECT u.id FROM usuarios u
       WHERE u.rol::text <> 'super_admin'
         AND EXISTS (SELECT 1 FROM usuario_condominio uc
                      WHERE uc.usuario_id = u.id AND uc.condominio_id = ${id})
         AND NOT EXISTS (SELECT 1 FROM usuario_condominio uc
                          WHERE uc.usuario_id = u.id AND uc.condominio_id <> ${id})`);

    const alcance = await this.calcularAlcance(em, id);
    alcance.delete('condominios');

    // Los disparadores de auditoría insertarían filas nuevas ligadas al condominio mientras se borra.
    const apagados = await this.apagarAuditoria(em, [...alcance.keys()]);

    let pendientes = [...alcance.keys()];
    for (let pasada = 0; pasada < MAX_PASADAS && pendientes.length; pasada++) {
      const siguientes: string[] = [];
      for (const t of pendientes) {
        const pred = alcance.get(t)!;
        // ¿ya se fue por borrado en cascada de su padre?
        const quedan = await em.query(
          `SELECT 1 FROM ${t} WHERE ${pred} LIMIT 1`,
        );
        if (!quedan.length) continue;
        await em.query(`SAVEPOINT purga_t`);
        try {
          const r = await em.query(`DELETE FROM ${t} WHERE ${pred}`);
          await em.query(`RELEASE SAVEPOINT purga_t`);
          const n = Array.isArray(r) ? Number(r[1] ?? 0) : 0;
          if (n) resumen[t] = (resumen[t] ?? 0) + n;
        } catch (e) {
          await em.query(`ROLLBACK TO SAVEPOINT purga_t`);
          // 23xxx: aún la referencia otra tabla (o bitácora inmutable que se va en cascada): reintentar
          if (!codigoError(e).startsWith('23')) throw e;
          siguientes.push(t);
        }
      }
      pendientes = siguientes;
    }
    if (pendientes.length) {
      throw new Error(
        `No se pudieron vaciar: ${pendientes.join(', ')} (la transacción se revierte)`,
      );
    }

    // Bitácora generada durante el borrado y filas de auditoría que aún citan al condominio.
    await em.query(`DELETE FROM auditoria WHERE condominio_id = $1`, [id]);
    const c = await em.query(`DELETE FROM condominios WHERE id = $1`, [id]);
    const nCond = Array.isArray(c) ? Number(c[1] ?? 0) : 0;
    if (nCond) resumen['condominios'] = nCond;

    for (const a of apagados) {
      await em.query(`ALTER TABLE ${a.tabla} ENABLE TRIGGER "${a.trigger}"`);
    }

    // Constancia a nivel plataforma, SIN datos personales (condominio_id NULL: no depende del tenant).
    await em.query(`SAVEPOINT purga_log`);
    try {
      await em.query(
        `INSERT INTO auditoria (accion, tabla_afectada, condominio_id, registro_id, detalle)
         VALUES ('PURGA', 'condominios', NULL, $1, $2::jsonb)`,
        [
          id,
          JSON.stringify({
            motivo: `Sin pago ${DIAS_RETENCION_DATOS} días después del corte de acceso`,
            filas_por_tabla: resumen,
          }),
        ],
      );
      await em.query(`RELEASE SAVEPOINT purga_log`);
    } catch {
      await em.query(`ROLLBACK TO SAVEPOINT purga_log`);
    }
  }

  /**
   * tabla -> condición SQL que selecciona sus filas del condominio. Parte de las tablas con
   * `condominio_id` (más `condominios` y `usuarios` exclusivos) y avanza por las claves foráneas.
   */
  private async calcularAlcance(
    em: EntityManager,
    id: number,
  ): Promise<Map<string, string>> {
    const conCondominio: { tabla: string }[] = await em.query(`
      SELECT c.oid::regclass::text AS tabla
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'condominio_id' AND NOT a.attisdropped
       WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','analytics')`);

    const fks: Fk[] = await em.query(`
      SELECT con.conrelid::regclass::text  AS hija,
             con.confrelid::regclass::text AS padre,
             quote_ident(a.attname)        AS col_hija,
             quote_ident(af.attname)       AS col_padre
        FROM pg_constraint con
        JOIN pg_attribute a  ON a.attrelid  = con.conrelid  AND a.attnum  = con.conkey[1]
        JOIN pg_attribute af ON af.attrelid = con.confrelid AND af.attnum = con.confkey[1]
        JOIN pg_namespace n  ON n.oid = con.connamespace
       WHERE con.contype = 'f' AND array_length(con.conkey, 1) = 1
         AND n.nspname IN ('public','analytics')`);

    const condiciones = new Map<string, string[]>();
    const sumar = (t: string, c: string): boolean => {
      const l = condiciones.get(t) ?? [];
      if (l.includes(c)) return false;
      l.push(c);
      condiciones.set(t, l);
      return true;
    };

    for (const { tabla } of conCondominio)
      sumar(tabla, `condominio_id = ${id}`);
    sumar('condominios', `id = ${id}`);
    sumar('usuarios', `id IN (SELECT id FROM _purga_usuarios)`);

    const unir = (t: string) =>
      condiciones
        .get(t)!
        .map((c) => `(${c})`)
        .join(' OR ');

    // Punto fijo: cualquier tabla que apunte (FK) a filas que se borran, también se limpia.
    let cambio = true;
    for (let i = 0; cambio && i < 20; i++) {
      cambio = false;
      for (const fk of fks) {
        if (!condiciones.has(fk.padre) || fk.hija === fk.padre) continue;
        const c = `${fk.col_hija} IN (SELECT ${fk.col_padre} FROM ${fk.padre} WHERE ${unir(fk.padre)})`;
        if (sumar(fk.hija, c)) cambio = true;
      }
    }

    // Las membresías se borran como cualquier otra fila del condominio (tienen condominio_id).
    const alcance = new Map<string, string>();
    for (const t of condiciones.keys()) alcance.set(t, unir(t));
    return alcance;
  }

  private async apagarAuditoria(
    em: EntityManager,
    tablas: string[],
  ): Promise<{ tabla: string; trigger: string }[]> {
    const filas: { tabla: string; trigger: string }[] = await em.query(`
      SELECT c.oid::regclass::text AS tabla, t.tgname AS trigger
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal AND t.tgname LIKE 'trg\\_audit\\_%' AND t.tgenabled <> 'D'`);
    const apagados: { tabla: string; trigger: string }[] = [];
    for (const f of filas) {
      if (!tablas.includes(f.tabla)) continue;
      await em.query(`SAVEPOINT purga_trg`);
      try {
        await em.query(`ALTER TABLE ${f.tabla} DISABLE TRIGGER "${f.trigger}"`);
        await em.query(`RELEASE SAVEPOINT purga_trg`);
        apagados.push(f);
      } catch {
        // sin permiso de propietario: se limpia la bitácora residual al final
        await em.query(`ROLLBACK TO SAVEPOINT purga_trg`);
      }
    }
    return apagados;
  }

  private async refrescarAnalitica() {
    try {
      await this.dataSource.query(
        `REFRESH MATERIALIZED VIEW analytics.hechos_ingresos`,
      );
    } catch (e) {
      this.logger.warn(
        `No se pudo refrescar analytics.hechos_ingresos: ${(e as Error).message}`,
      );
    }
  }
}
