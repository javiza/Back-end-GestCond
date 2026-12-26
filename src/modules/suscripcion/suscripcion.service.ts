import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { FlowClient, FlowError, FlowPago } from './flow.client';
import {
  Acceso,
  avisoTermino,
  calcularPeriodo,
  DIAS_RETENCION_DATOS,
  DIAS_TRIAL,
  evaluarAcceso,
  EstadoSuscripcion,
  FilaSuscripcion,
  resultadoFallo,
  tieneTarjeta,
} from './suscripcion.logic';

export type ResultadoRetorno =
  | 'ok'
  | 'pago_rechazado'
  | 'tarjeta_rechazada'
  | 'error';

export interface ResultadoCobro {
  estado: 'PAGADO' | 'RECHAZADO' | 'PENDIENTE';
  mensaje?: string;
}

/**
 * Las columnas `timestamp` (sin zona) guardan la hora de pared de la sesión de Postgres, mientras que
 * Node corre en America/Santiago: leerlas tal cual desplaza las fechas. Por eso Postgres entrega el
 * INSTANTE real (epoch en ms) y las escrituras pasan instantes ISO con zona explícita (ver `ts`).
 */
const ms = (c: string) =>
  `(EXTRACT(EPOCH FROM (s.${c} AT TIME ZONE current_setting('TimeZone'))) * 1000)::float8 AS ${c}`;
/** Fragmento SQL: convierte un parámetro ISO (con zona) a la hora de pared de la sesión. */
const ts = (n: number) =>
  `($${n}::timestamptz AT TIME ZONE current_setting('TimeZone'))`;

const SQL_FILA = `
  SELECT s.id, s.condominio_id, s.estado, s.modalidad_registro,
         ${ms('fin_trial')}, ${ms('periodo_actual_inicio')}, ${ms('periodo_actual_fin')},
         ${ms('proximo_intento_cobro')}, ${ms('tarjeta_registrada_en')},
         s.proveedor_cliente_id, s.tarjeta_marca, s.tarjeta_ultimos4,
         s.intentos_cobro, s.cancelar_al_fin_periodo,
         p.precio_mensual, p.codigo AS plan_codigo, p.nombre AS plan_nombre
    FROM suscripciones s JOIN planes p ON p.id = s.plan_id`;

const FECHAS = [
  'fin_trial',
  'periodo_actual_inicio',
  'periodo_actual_fin',
  'proximo_intento_cobro',
  'tarjeta_registrada_en',
] as const;

/** Convierte los epoch (ms) devueltos por SQL_FILA en Date. */
function mapFila(r: any): FilaSuscripcion | null {
  if (!r) return null;
  for (const c of FECHAS) r[c] = r[c] === null ? null : new Date(Number(r[c]));
  return r as FilaSuscripcion;
}

@Injectable()
export class SuscripcionService {
  private readonly logger = new Logger(SuscripcionService.name);
  /** Caché corta del acceso por condominio (evita una consulta por petición). */
  private readonly cacheAcceso = new Map<
    number,
    { expira: number; acceso: Acceso }
  >();
  private static readonly TTL_CACHE_MS = 30_000;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly flow: FlowClient,
  ) {}

  get cobrosHabilitados(): boolean {
    return this.flow.configurado;
  }

  invalidar(condominioId: number) {
    this.cacheAcceso.delete(condominioId);
  }

  // ---------- Lectura ----------

  private async fila(
    condominioId: number,
    em: EntityManager | DataSource = this.dataSource,
  ): Promise<FilaSuscripcion | null> {
    const r = await em.query(
      `${SQL_FILA} WHERE s.condominio_id = $1
        ORDER BY (s.estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')) DESC, s.id DESC
        LIMIT 1`,
      [condominioId],
    );
    return mapFila(r[0]);
  }

  private async filaPorId(
    id: number,
    em: EntityManager | DataSource = this.dataSource,
  ): Promise<FilaSuscripcion | null> {
    const r = await em.query(`${SQL_FILA} WHERE s.id = $1`, [id]);
    return mapFila(r[0]);
  }

  /** Acceso del condominio (con caché). Sin cobros configurados no se bloquea nada. */
  async accesoDe(condominioId: number): Promise<Acceso> {
    if (!this.cobrosHabilitados) return { bloqueado: false };
    const hit = this.cacheAcceso.get(condominioId);
    if (hit && hit.expira > Date.now()) return hit.acceso;
    const acceso = evaluarAcceso(await this.fila(condominioId));
    this.cacheAcceso.set(condominioId, {
      expira: Date.now() + SuscripcionService.TTL_CACHE_MS,
      acceso,
    });
    return acceso;
  }

  async estado(condominioId: number) {
    const f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('El condominio no tiene suscripción.');
    // Sin cobros configurados no se bloquea (igual que accesoDe)
      const acceso: Acceso = this.cobrosHabilitados
        ? evaluarAcceso(f)
        : { bloqueado: false };
    const ahora = Date.now();
    const diasTrial =
      f.estado === 'TRIAL' && f.fin_trial
        ? Math.max(
            0,
            Math.ceil((new Date(f.fin_trial).getTime() - ahora) / 86_400_000),
          )
        : null;
    return {
      pasarela_configurada: this.cobrosHabilitados,
      estado: f.estado,
      modalidad: f.modalidad_registro,
      plan: {
        codigo: f.plan_codigo,
        nombre: f.plan_nombre,
        precio_mensual:
          f.precio_mensual === null ? null : Number(f.precio_mensual),
        moneda: 'CLP',
      },
      dias_trial: DIAS_TRIAL,
      fin_trial: f.fin_trial,
      dias_restantes_trial: diasTrial,
      periodo_actual_fin: f.periodo_actual_fin,
      proximo_cobro:
        f.estado === 'TRIAL' || f.estado === 'ACTIVE' || f.estado === 'PAST_DUE'
          ? f.proximo_intento_cobro
          : null,
      cancelar_al_fin_periodo: f.cancelar_al_fin_periodo,
      tarjeta: tieneTarjeta(f)
        ? { marca: f.tarjeta_marca, ultimos4: f.tarjeta_ultimos4 }
        : null,
      requiere_tarjeta: !tieneTarjeta(f) && f.estado !== 'CANCELLED',
      acceso_bloqueado: acceso.bloqueado,
      codigo_bloqueo: acceso.codigo ?? null,
      mensaje: acceso.mensaje ?? null,
      intentos_cobro: f.intentos_cobro,
      aviso_termino: avisoTermino(f, this.cobrosHabilitados),
    };
  }

  async pagos(condominioId: number) {
    const filas = await this.dataSource.query(
      `SELECT id, monto, moneda, estado, periodo_desde, periodo_hasta,
              (EXTRACT(EPOCH FROM (fecha_pago AT TIME ZONE current_setting('TimeZone'))) * 1000)::float8 AS fecha_pago,
              (EXTRACT(EPOCH FROM (fecha_creacion AT TIME ZONE current_setting('TimeZone'))) * 1000)::float8 AS fecha_creacion
         FROM pagos WHERE condominio_id = $1 ORDER BY id DESC LIMIT 24`,
      [condominioId],
    );
    return filas.map((p: any) => ({
      ...p,
      fecha_pago: p.fecha_pago === null ? null : new Date(p.fecha_pago),
      fecha_creacion: new Date(p.fecha_creacion),
    }));
  }

  // ---------- Inscripción de tarjeta ----------

  /** Crea la inscripción en Flow y devuelve la URL a la que redirigir al navegador. */
  async iniciarInscripcion(
    condominioId: number,
    usuarioId: number,
    pagarAhora?: boolean,
  ): Promise<{ url: string }> {
    if (!this.cobrosHabilitados) {
      throw new ConflictException('La pasarela de pagos no está configurada.');
    }
    let f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('El condominio no tiene suscripción.');

    if (!f.proveedor_cliente_id) {
      const [u] = await this.dataSource.query(
        `SELECT nombre, email FROM usuarios WHERE id = $1`,
        [usuarioId],
      );
      try {
        const c = await this.flow.crearCliente({
          name: u?.nombre || 'Administrador',
          email: u?.email,
          externalId: `cond-${condominioId}`,
        });
        // solo escribe si nadie lo hizo antes (doble clic / dos pestañas)
        await this.dataSource.query(
          `UPDATE suscripciones
              SET proveedor_cliente_id = $1, proveedor_pago = 'FLOW', fecha_actualizacion = NOW()
            WHERE id = $2 AND proveedor_cliente_id IS NULL`,
          [c.customerId, f.id],
        );
      } catch (e) {
        throw this.errorPasarela(e);
      }
      f = (await this.fila(condominioId))!;
    }

    // Manda la última elección: quien vuelve a "prueba gratis" no debe ser cobrado.
    // Si la petición no trae elección, se respeta la del registro.
    if (pagarAhora !== undefined && f.estado === 'TRIAL') {
      await this.dataSource.query(
        `UPDATE suscripciones SET modalidad_registro = $2 WHERE id = $1`,
        [f.id, pagarAhora ? 'PAGAR_AHORA' : 'TRIAL'],
      );
    }

    const retorno = `${this.apiPublicUrl()}/suscripcion/flow/retorno`;
    try {
      const r = await this.flow.iniciarRegistroTarjeta(
        f.proveedor_cliente_id as string,
        retorno,
      );
      await this.dataSource.query(
        `INSERT INTO tarjeta_inscripciones (suscripcion_id, condominio_id, token)
         VALUES ($1,$2,$3)`,
        [f.id, condominioId, r.token],
      );
      return { url: r.urlRedireccion };
    } catch (e) {
      throw this.errorPasarela(e);
    }
  }

  /**
   * Retorno público de Flow tras inscribir la tarjeta. Nunca se confía en lo que trae la petición:
   * el token se verifica contra la API de Flow (firmada) y debe existir como inscripción pendiente.
   */
  async confirmarInscripcion(token: string): Promise<ResultadoRetorno> {
    if (!token || typeof token !== 'string' || token.length > 120)
      return 'error';
    const [insc] = await this.dataSource.query(
      `SELECT id, suscripcion_id, condominio_id, estado FROM tarjeta_inscripciones WHERE token = $1`,
      [token],
    );
    if (!insc) return 'error';
    if (insc.estado === 'OK') return 'ok';
    if (insc.estado === 'FALLIDA') return 'tarjeta_rechazada';

    let st;
    try {
      st = await this.flow.estadoRegistroTarjeta(token);
    } catch (e) {
      this.logger.error(`getRegisterStatus falló: ${(e as Error).message}`);
      return 'error';
    }

    const f = await this.filaPorId(insc.suscripcion_id);
    if (!f || st.customerId !== f.proveedor_cliente_id) return 'error';

    if (String(st.status) !== '1') {
      await this.dataSource.query(
        `UPDATE tarjeta_inscripciones SET estado='FALLIDA', resuelta_en = NOW() WHERE id = $1`,
        [insc.id],
      );
      return 'tarjeta_rechazada';
    }

    await this.dataSource.transaction(async (em) => {
      await em.query(
        `UPDATE tarjeta_inscripciones SET estado='OK', resuelta_en = NOW() WHERE id = $1`,
        [insc.id],
      );
      // En TRIAL el primer cobro queda programado para el fin de la prueba; en PAST_DUE se reintenta ya.
      await em.query(
        `UPDATE suscripciones
            SET tarjeta_marca = $2, tarjeta_ultimos4 = $3, tarjeta_registrada_en = NOW(),
                proximo_intento_cobro = CASE
                    WHEN estado = 'TRIAL'    THEN fin_trial
                    WHEN estado = 'PAST_DUE' THEN NOW()
                    ELSE proximo_intento_cobro END,
                fecha_actualizacion = NOW()
          WHERE id = $1`,
        [f.id, st.creditCardType ?? null, st.last4CardDigits ?? null],
      );
    });
    this.invalidar(f.condominio_id);

    const quiereCobro =
      (f.estado === 'TRIAL' && f.modalidad_registro === 'PAGAR_AHORA') ||
      (f.estado === 'TRIAL' &&
        !!f.fin_trial &&
        new Date(f.fin_trial).getTime() <= Date.now()) ||
      f.estado === 'SUSPENDED' ||
      f.estado === 'EXPIRED';
    if (quiereCobro) {
      const r = await this.cobrar(f.id, { manual: true });
      return r.estado === 'PAGADO' ? 'ok' : 'pago_rechazado';
    }
    return 'ok';
  }

  // ---------- Pago inmediato / cancelación ----------

  async pagarAhora(condominioId: number): Promise<ResultadoCobro> {
    if (!this.cobrosHabilitados) {
      throw new ConflictException('La pasarela de pagos no está configurada.');
    }
    const f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('El condominio no tiene suscripción.');
    if (!tieneTarjeta(f)) {
      throw new ConflictException('Primero registra una tarjeta.');
    }
    if (f.estado === 'ACTIVE') {
      throw new ConflictException('Tu plan ya está activo.');
    }
    return this.cobrar(f.id, { manual: true });
  }

  /**
   * Baja definitiva por eliminación de la cuenta: cierra la suscripción y detiene todo cobro.
   * Devuelve el id de cliente en Flow (si lo hay) para que se elimine en la pasarela.
   */
  async cancelarPorEliminacion(condominioId: number): Promise<string | null> {
    const f = await this.fila(condominioId);
    if (!f || !['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(f.estado))
      return f?.proveedor_cliente_id ?? null;
    await this.dataSource.transaction(async (em) => {
      await em.query(
        `UPDATE suscripciones
            SET estado = 'CANCELLED', proximo_intento_cobro = NULL, cancelada_en = NOW(),
                fecha_actualizacion = NOW()
          WHERE id = $1`,
        [f.id],
      );
      await this.evento(
        em,
        f,
        'CANCELLED',
        'Cuenta eliminada por el administrador',
      );
    });
    this.invalidar(condominioId);
    return f.proveedor_cliente_id ?? null;
  }

  async cancelar(condominioId: number, cancelar: boolean) {
    const f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('El condominio no tiene suscripción.');
    if (!['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(f.estado)) {
      throw new BadRequestException('La suscripción no está vigente.');
    }
    await this.dataSource.query(
      `UPDATE suscripciones SET cancelar_al_fin_periodo = $2, fecha_actualizacion = NOW() WHERE id = $1`,
      [f.id, cancelar],
    );
    this.invalidar(condominioId);
    return this.estado(condominioId);
  }

  // ---------- Cobro (núcleo) ----------

  /**
   * Intenta cobrar una suscripción con la tarjeta inscrita.
   *  - Antes de crear un cobro nuevo concilia los PENDIENTES contra Flow: si una respuesta se perdió
   *    (timeout), el cobro igual se registra y NO se cobra dos veces.
   *  - commerceOrder único por (suscripción, ciclo, intento) + índice único en pagos.
   *  - manual=true (el administrador pulsó "Pagar ahora"): un rechazo no empeora el estado.
   */
  async cobrar(
    suscripcionId: number,
    opts: { manual?: boolean } = {},
  ): Promise<ResultadoCobro> {
    let f = await this.filaPorId(suscripcionId);
    if (!f) throw new NotFoundException('Suscripción no encontrada.');

    // 1) conciliar pendientes
    const previo = await this.conciliarPendientes(f, !!opts.manual);
    if (previo) return previo;
    f = (await this.filaPorId(suscripcionId))!;
    // otra petición pudo activar el plan mientras esta esperaba
    if (opts.manual && f.estado === 'ACTIVE') return { estado: 'PAGADO' };

    // 2) cobro nuevo
    const [{ n }] = await this.dataSource.query(
      `SELECT COUNT(*)::int AS n FROM pagos WHERE suscripcion_id = $1 AND estado = 'PAGADO'`,
      [suscripcionId],
    );
    const orden = `SENTRI-S${f.id}-C${n + 1}-I${f.intentos_cobro + 1}-${Date.now().toString(36)}`;
    const monto = Number(f.precio_mensual);
    if (!monto || monto <= 0) {
      throw new ConflictException('El plan no tiene precio definido.');
    }
    const { desde, hasta } = calcularPeriodo(f);

    let pagoId: number;
    try {
      const [p] = await this.dataSource.query(
        `INSERT INTO pagos (suscripcion_id, condominio_id, monto, moneda, estado, periodo_desde,
                            periodo_hasta, proveedor, referencia_externa)
         VALUES ($1,$2,$3,'CLP','PENDIENTE',$4,$5,'FLOW',$6) RETURNING id`,
        [f.id, f.condominio_id, monto, desde, hasta, orden],
      );
      pagoId = p.id;
    } catch (e: any) {
      if (e?.code === '23505') return { estado: 'PENDIENTE' };
      throw e;
    }

    // Ya con el cobro reservado, se comprueba que nadie haya pagado este periodo entretanto
    const actual = (await this.filaPorId(suscripcionId))!;
    if (
      actual.periodo_actual_fin?.getTime?.() !==
      f.periodo_actual_fin?.getTime?.()
    ) {
      await this.marcarPago(pagoId, 'ANULADO');
      return { estado: 'PAGADO' };
    }

    let r: FlowPago;
    try {
      r = await this.flow.cobrar({
        customerId: f.proveedor_cliente_id as string,
        amount: monto,
        subject: `Registeria - suscripción mensual (${f.plan_nombre})`,
        commerceOrder: orden,
        optionals: { condominio_id: f.condominio_id },
      });
    } catch (e) {
      if (e instanceof FlowError && e.http) {
        // Flow respondió con error de negocio (sin tarjeta, monto, etc.): no hubo cargo
        await this.marcarPago(pagoId, 'FALLIDO');
        await this.registrarFallo(f, !!opts.manual, (e as Error).message);
        return { estado: 'RECHAZADO', mensaje: (e as Error).message };
      }
      // sin respuesta: queda PENDIENTE y se concilia en el próximo intento
      this.logger.warn(
        `Cobro ${orden} sin respuesta; queda pendiente de conciliar.`,
      );
      return {
        estado: 'PENDIENTE',
        mensaje: 'No hubo respuesta de la pasarela.',
      };
    }

    if (r.status === 1) {
      await this.aplicarPagoExitoso(f, pagoId, r, !!opts.manual);
      return { estado: 'PAGADO' };
    }
    if (r.status === 2 || r.status === 4) {
      await this.marcarPago(pagoId, 'FALLIDO');
      await this.registrarFallo(
        f,
        !!opts.manual,
        'Pago rechazado por el emisor',
      );
      return { estado: 'RECHAZADO', mensaje: 'La tarjeta fue rechazada.' };
    }
    return { estado: 'PENDIENTE' };
  }

  /**
   * Resuelve contra Flow los cobros que quedaron sin respuesta. Devuelve un resultado si alguno
   * resultó pagado o sigue en proceso; null si no queda nada pendiente.
   */
  private async conciliarPendientes(
    f: FilaSuscripcion,
    manual: boolean,
  ): Promise<ResultadoCobro | null> {
    const pendientes = await this.dataSource.query(
      `SELECT id, referencia_externa, creado_hace_min FROM (
         SELECT id, referencia_externa,
                EXTRACT(EPOCH FROM (NOW() - fecha_creacion))/60 AS creado_hace_min
           FROM pagos WHERE suscripcion_id = $1 AND estado = 'PENDIENTE' AND proveedor = 'FLOW'
       ) t`,
      [f.id],
    );
    for (const p of pendientes) {
      try {
        const st = await this.flow.estadoPagoPorOrden(p.referencia_externa);
        if (st.status === 1) {
          await this.aplicarPagoExitoso(f, p.id, st, manual);
          return { estado: 'PAGADO' };
        }
        if (st.status === 2 || st.status === 4) {
          await this.marcarPago(p.id, 'FALLIDO');
        } else {
          return { estado: 'PENDIENTE', mensaje: 'Hay un cobro en proceso.' };
        }
      } catch (e) {
        if (
          e instanceof FlowError &&
          e.http &&
          Number(p.creado_hace_min) > 10
        ) {
          await this.marcarPago(p.id, 'ANULADO'); // Flow no conoce la orden: nunca se cobró
        } else {
          return { estado: 'PENDIENTE', mensaje: 'Hay un cobro en proceso.' };
        }
      }
    }
    return null;
  }

  private async marcarPago(id: number, estado: 'FALLIDO' | 'ANULADO') {
    await this.dataSource.query(
      `UPDATE pagos SET estado = $2 WHERE id = $1 AND estado = 'PENDIENTE'`,
      [id, estado],
    );
  }

  private async aplicarPagoExitoso(
    f: FilaSuscripcion,
    pagoId: number,
    st: FlowPago,
    manual: boolean,
  ) {
    const { desde, hasta } = calcularPeriodo(f);
    await this.dataSource.transaction(async (em) => {
      const upd = await em.query(
        `UPDATE pagos SET estado = 'PAGADO', fecha_pago = NOW(),
                          periodo_desde = $2, periodo_hasta = $3
          WHERE id = $1 AND estado <> 'PAGADO' RETURNING id`,
        [pagoId, desde, hasta],
      );
      if (!upd.length) return; // ya aplicado (conciliación repetida)
      await em.query(
        `UPDATE suscripciones
            SET estado = 'ACTIVE', periodo_actual_inicio = ${ts(2)}, periodo_actual_fin = ${ts(3)},
                proximo_intento_cobro = ${ts(3)}, intentos_cobro = 0, fecha_actualizacion = NOW(),
                acceso_cortado_en = NULL,
                -- pagar por decisión propia anula una cancelación anterior
                cancelar_al_fin_periodo = cancelar_al_fin_periodo AND NOT $4::boolean
          WHERE id = $1`,
        [f.id, desde.toISOString(), hasta.toISOString(), manual],
      );
      await this.evento(
        em,
        f,
        'ACTIVE',
        `Pago recibido (orden Flow ${st.flowOrder})`,
      );
    });
    this.invalidar(f.condominio_id);
  }

  private async registrarFallo(
    f: FilaSuscripcion,
    manual: boolean,
    motivo: string,
  ) {
    if (manual) return; // el admin pulsó "Pagar ahora": no empeora el estado
    const r = resultadoFallo(f);
    await this.dataSource.transaction(async (em) => {
      await em.query(
        `UPDATE suscripciones
            SET estado = $2, intentos_cobro = $3, proximo_intento_cobro = ${ts(4)}, fecha_actualizacion = NOW(),
                -- al suspenderse se corta el acceso y empieza a correr el plazo de retención de datos
                acceso_cortado_en = CASE WHEN $5::boolean THEN COALESCE(acceso_cortado_en, NOW())
                                         ELSE acceso_cortado_en END
          WHERE id = $1`,
        [
          f.id,
          r.estado,
          r.intentos,
          r.proximoIntento?.toISOString() ?? null,
          r.estado === 'SUSPENDED',
        ],
      );
      await this.evento(
        em,
        f,
        r.estado,
        `Cobro rechazado (intento ${r.intentos}): ${motivo}`,
      );
    });
    this.invalidar(f.condominio_id);
  }

  private async evento(
    em: EntityManager,
    f: FilaSuscripcion,
    nuevo: EstadoSuscripcion,
    motivo: string,
  ) {
    await em.query(
      `INSERT INTO suscripcion_eventos (suscripcion_id, condominio_id, estado_anterior, estado_nuevo, motivo)
       VALUES ($1,$2,$3,$4,$5)`,
      [f.id, f.condominio_id, f.estado, nuevo, motivo],
    );
  }

  // ---------- Cron ----------

  /** Procesa las suscripciones con cobro/vencimiento pendiente. Seguro con varias instancias. */
  async procesarVencimientos(limite = 50): Promise<number> {
    if (!this.cobrosHabilitados) return 0;
    const due = await this.dataSource.query(
      `SELECT id FROM suscripciones
        WHERE proximo_intento_cobro IS NOT NULL AND proximo_intento_cobro <= NOW()
          AND estado IN ('TRIAL','ACTIVE','PAST_DUE')
        ORDER BY proximo_intento_cobro LIMIT $1`,
      [limite],
    );
    let procesadas = 0;
    for (const { id } of due) {
      // "reclamo": solo una instancia gana; si el proceso muere, se reintenta en 30 min
      const claim = await this.dataSource.query(
        `UPDATE suscripciones SET proximo_intento_cobro = NOW() + INTERVAL '30 minutes'
          WHERE id = $1 AND proximo_intento_cobro <= NOW() RETURNING id`,
        [id],
      );
      if (!claim.length) continue;
      try {
        await this.procesarUna(id);
        procesadas++;
      } catch (e) {
        this.logger.error(`Suscripción ${id}: ${(e as Error).message}`);
      }
    }
    return procesadas;
  }

  private async procesarUna(id: number) {
    const f = await this.filaPorId(id);
    if (!f) return;

    const cerrar = async (estado: EstadoSuscripcion, motivo: string) => {
      await this.dataSource.transaction(async (em) => {
        await em.query(
          `UPDATE suscripciones
              SET estado = $2, proximo_intento_cobro = NULL, cancelada_en = NOW(),
                  acceso_cortado_en = COALESCE(acceso_cortado_en, NOW()),
                  fecha_actualizacion = NOW()
            WHERE id = $1`,
          [f.id, estado],
        );
        await this.evento(em, f, estado, motivo);
      });
      this.invalidar(f.condominio_id);
    };

    if (f.estado === 'TRIAL') {
      if (f.cancelar_al_fin_periodo)
        return cerrar('EXPIRED', 'Prueba cancelada por el administrador');
      if (!tieneTarjeta(f))
        return cerrar('EXPIRED', 'Prueba terminada sin tarjeta');
    }
    // También con pago atrasado: quien canceló no recibe nuevos cobros.
    if (
      (f.estado === 'ACTIVE' || f.estado === 'PAST_DUE') &&
      f.cancelar_al_fin_periodo
    ) {
      // un cobro anterior sin respuesta pudo haberse pagado: se resuelve antes de cerrar
      if (await this.conciliarPendientes(f, false)) return;
      return cerrar(
        'CANCELLED',
        'Cancelada por el administrador al fin del periodo',
      );
    }
    await this.cobrar(f.id);
  }

  /**
   * Condominios cuyo último estado es de corte (sin pago) y cuyo plazo de retención ya se cumplió.
   * `PurgaDatosService` vuelve a comprobarlo dentro de su transacción antes de borrar nada.
   */
  async condominiosParaPurgar(
    limite = 5,
  ): Promise<{ condominio_id: number }[]> {
    return this.dataSource.query(
      `SELECT u.condominio_id
         FROM (
           SELECT DISTINCT ON (condominio_id) condominio_id, estado, acceso_cortado_en
             FROM suscripciones
            ORDER BY condominio_id,
                     (estado IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')) DESC, id DESC
         ) u
        WHERE u.estado IN ('SUSPENDED','EXPIRED','CANCELLED','PAST_DUE')
          AND u.acceso_cortado_en IS NOT NULL
          AND u.acceso_cortado_en <= NOW() - make_interval(days => $2::int)
        ORDER BY u.acceso_cortado_en
        LIMIT $1`,
      [limite, DIAS_RETENCION_DATOS],
    );
  }

  // ---------- util ----------

  private apiPublicUrl(): string {
    return (
      process.env.API_PUBLIC_URL ||
      'https://back-end-gestcond-0lpi.onrender.com'
    ).replace(/\/+$/, '');
  }

  frontUrl(): string {
    return (
      process.env.FRONT_URL || 'https://front-end-gestcond.onrender.com'
    ).replace(/\/+$/, '');
  }

  private errorPasarela(e: unknown): Error {
    if (e instanceof FlowError) {
      this.logger.error(`Flow: ${e.message} (${e.codigo ?? e.http ?? '-'})`);
      return new ConflictException(
        'No se pudo contactar la pasarela de pagos. Intenta nuevamente en unos minutos.',
      );
    }
    return e as Error;
  }
}
