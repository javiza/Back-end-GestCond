import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { MailService } from '../comunicaciones/mail.service';
import { MercadoPagoClient, MpError, MpFactura } from './mercadopago.client';
import {
  Acceso,
  avisoTermino,
  calcularPeriodo,
  DIAS_RETENCION_DATOS,
  DIAS_TRIAL,
  esExenta,
  evaluarAcceso,
  EstadoSuscripcion,
  fechaCorte,
  FilaSuscripcion,
  tieneTarjeta,
} from './suscripcion.logic';
import { conIva } from '../../common/iva';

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
         s.intentos_cobro, s.cancelar_al_fin_periodo, s.proveedor_pago,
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
    private readonly mp: MercadoPagoClient,
    private readonly mail?: MailService,
  ) {}

  get cobrosHabilitados(): boolean {
    return this.mp.configurado;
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
    if (!f) throw new NotFoundException('La comunidad no tiene suscripción.');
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
      requiere_tarjeta: !tieneTarjeta(f) && !esExenta(f),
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

  // ---------- Autorización del cobro automático ----------

  /** Id de la suscripción en Mercado Pago (los ids antiguos de Flow se ignoran). */
  private idMp(f: FilaSuscripcion): string | null {
    return (f as any).proveedor_pago === 'MERCADOPAGO'
      ? f.proveedor_cliente_id
      : null;
  }

  /** Crea la suscripción en Mercado Pago y devuelve la URL donde el cliente la autoriza. */
  async iniciarPago(
    condominioId: number,
    usuarioId: number,
  ): Promise<{ url: string }> {
    if (!this.cobrosHabilitados) {
      throw new ConflictException('La pasarela de pagos no está configurada.');
    }
    let f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('La comunidad no tiene suscripción.');
    const anterior = this.idMp(f);
    if (anterior) {
      await this.sincronizar(f.id); // puede que ya la haya autorizado
      f = (await this.filaPorId(f.id))!;
      if (tieneTarjeta(f) && (f.estado === 'TRIAL' || f.estado === 'ACTIVE')) {
        throw new ConflictException('El pago automático ya está activo.');
      }
    }
    const neto = Number(f.precio_mensual);
    if (!neto || neto <= 0) {
      throw new ConflictException('El plan no tiene precio definido.');
    }
    const monto = conIva(neto).total; // lo que se cobra incluye el IVA
    const [u] = await this.dataSource.query(
      `SELECT email FROM usuarios WHERE id = $1`,
      [usuarioId],
    );
    // Con días ya cubiertos (prueba o periodo pagado) el primer cargo parte al terminar.
    const cubierto =
      f.estado === 'TRIAL'
        ? f.fin_trial
        : f.estado === 'ACTIVE'
          ? f.periodo_actual_fin
          : null;
    try {
      if (anterior) await this.mp.cancelar(anterior); // nunca dos cobros a la vez
      const s = await this.mp.crearSuscripcion({
        referencia: `REG-${f.id}`,
        motivo: `Registeria - plan ${f.plan_nombre} mensual`,
        email: u?.email,
        monto,
        inicio: cubierto && cubierto > new Date() ? cubierto : undefined,
        retorno: `${this.frontUrl()}/suscripcion?res=retorno`,
      });
      await this.dataSource.query(
        `UPDATE suscripciones
            SET proveedor_cliente_id = $2, proveedor_pago = 'MERCADOPAGO',
                tarjeta_registrada_en = NULL, tarjeta_marca = NULL, tarjeta_ultimos4 = NULL,
                fecha_actualizacion = NOW()
          WHERE id = $1`,
        [f.id, s.id],
      );
      this.invalidar(condominioId);
      if (!s.init_point) throw new MpError('Respuesta sin init_point');
      return { url: s.init_point };
    } catch (e) {
      throw this.errorPasarela(e);
    }
  }

  /** El administrador volvió de Mercado Pago o pulsó "Actualizar". */
  async verificar(condominioId: number) {
    const f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('La comunidad no tiene suscripción.');
    try {
      await this.sincronizar(f.id);
    } catch (e) {
      throw this.errorPasarela(e);
    }
    return this.estado(condominioId);
  }

  // ---------- Sincronización con Mercado Pago ----------

  /** La verdad sobre autorizaciones y cobros siempre se lee desde la API de Mercado Pago. */
  async sincronizar(suscripcionId: number): Promise<void> {
    const f = await this.filaPorId(suscripcionId);
    if (!f) return;
    const id = this.idMp(f);
    if (!id || !this.cobrosHabilitados) return;

    const s = await this.mp.obtener(id);
    const facturas = await this.mp.facturas(id);
    facturas.sort((a, b) =>
      String(a.debit_date ?? a.date_created).localeCompare(
        String(b.debit_date ?? b.date_created),
      ),
    );
    for (const factura of facturas) await this.aplicarFactura(f.id, factura);

    if (s.status === 'authorized') {
      await this.dataSource.query(
        `UPDATE suscripciones
            SET tarjeta_registrada_en = NOW(), tarjeta_marca = 'Mercado Pago',
                cancelar_al_fin_periodo = FALSE, fecha_actualizacion = NOW()
          WHERE id = $1 AND tarjeta_registrada_en IS NULL`,
        [f.id],
      );
    } else if (s.status === 'cancelled' || s.status === 'paused') {
      await this.dataSource.query(
        `UPDATE suscripciones SET tarjeta_registrada_en = NULL, fecha_actualizacion = NOW()
          WHERE id = $1`,
        [f.id],
      );
    }
    this.invalidar(f.condominio_id);
  }

  private async aplicarFactura(suscripcionId: number, factura: MpFactura) {
    const estado = factura.payment?.status;
    const ref = factura.payment?.id;
    if (!ref || (estado !== 'approved' && estado !== 'rejected')) return;

    await this.dataSource.transaction(async (em) => {
      // bloquea la fila: el webhook y el cron pueden llegar a la vez
      await em.query(`SELECT 1 FROM suscripciones WHERE id = $1 FOR UPDATE`, [
        suscripcionId,
      ]);
      const f = (await this.filaPorId(suscripcionId, em))!;
      const [pago] = await em.query(
        `SELECT id, estado FROM pagos WHERE proveedor = 'MERCADOPAGO' AND referencia_externa = $1`,
        [String(ref)],
      );
      if (pago && (pago.estado === 'PAGADO' || estado === 'rejected')) return;

      const monto = Number(factura.transaction_amount);
      const aprobado = estado === 'approved';
      const { desde, hasta } = calcularPeriodo(f);
      if (pago) {
        await em.query(
          `UPDATE pagos SET estado = 'PAGADO', fecha_pago = NOW() WHERE id = $1`,
          [pago.id],
        );
      } else {
        await em.query(
          `INSERT INTO pagos (suscripcion_id, condominio_id, monto, moneda, estado, periodo_desde,
                              periodo_hasta, proveedor, referencia_externa, fecha_pago)
           VALUES ($1,$2,$3,'CLP',$4::text,$5,$6,'MERCADOPAGO',$7,
                   CASE WHEN $4::text = 'PAGADO' THEN NOW() END)`,
          [
            f.id,
            f.condominio_id,
            monto,
            aprobado ? 'PAGADO' : 'FALLIDO',
            desde,
            hasta,
            String(ref),
          ],
        );
      }
      if (!aprobado) {
        await this.evento(em, f, f.estado, 'Cobro rechazado');
        return;
      }
      await em.query(
        `UPDATE suscripciones
            SET estado = 'ACTIVE', periodo_actual_inicio = ${ts(2)}, periodo_actual_fin = ${ts(3)},
                proximo_intento_cobro = ${ts(3)}, intentos_cobro = 0, cancelada_en = NULL,
                acceso_cortado_en = NULL, fecha_actualizacion = NOW()
          WHERE id = $1`,
        [f.id, desde.toISOString(), hasta.toISOString()],
      );
      await this.evento(em, f, 'ACTIVE', `Pago recibido (Mercado Pago ${ref})`);
    });
  }

  /** Aviso de Mercado Pago: solo dice qué revisar; los datos se consultan a la API. */
  async notificacion(tipo: string, dataId: string): Promise<void> {
    let preapproval: string | undefined;
    if (tipo === 'subscription_preapproval') preapproval = dataId;
    else if (tipo === 'subscription_authorized_payment') {
      preapproval = (await this.mp.factura(dataId)).preapproval_id;
    }
    if (!preapproval) return;
    const [r] = await this.dataSource.query(
      `SELECT id FROM suscripciones
        WHERE proveedor_pago = 'MERCADOPAGO' AND proveedor_cliente_id = $1`,
      [preapproval],
    );
    if (r) await this.sincronizar(r.id);
  }

  // ---------- Cancelación ----------

  /**
   * Baja por eliminación de la cuenta. Primero detiene el cobro en Mercado Pago: si no se puede,
   * falla y la cuenta no se elimina (seguiría cobrando).
   */
  async cancelarPorEliminacion(condominioId: number): Promise<void> {
    const f = await this.fila(condominioId);
    if (!f) return;
    const id = this.idMp(f);
    if (id && this.cobrosHabilitados) {
      try {
        await this.mp.cancelar(id);
      } catch (e) {
        throw this.errorPasarela(e);
      }
    }
    if (!['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(f.estado))
      return;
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
  }

  async cancelar(condominioId: number, cancelar: boolean) {
    let f = await this.fila(condominioId);
    if (!f) throw new NotFoundException('La comunidad no tiene suscripción.');
    if (!['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(f.estado)) {
      throw new BadRequestException('La suscripción no está vigente.');
    }
    const id = this.idMp(f);
    if (!cancelar && id) {
      throw new ConflictException(
        'El cobro se canceló en Mercado Pago. Para reactivarlo, autoriza el pago nuevamente.',
      );
    }
    if (cancelar && id && this.cobrosHabilitados) {
      try {
        await this.sincronizar(f.id);
        await this.mp.cancelar(id);
      } catch (e) {
        throw this.errorPasarela(e);
      }
    }
    f = (await this.filaPorId(f.id))!;
    await this.dataSource.query(
      `UPDATE suscripciones
          SET cancelar_al_fin_periodo = $2, fecha_actualizacion = NOW(),
              tarjeta_registrada_en = CASE WHEN $2::boolean THEN NULL ELSE tarjeta_registrada_en END
        WHERE id = $1`,
      [f.id, cancelar],
    );
    this.invalidar(condominioId);
    return this.estado(condominioId);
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

  /** Sincroniza cobros, corta pruebas y planes vencidos y avisa al administrador. */
  async procesarVencimientos(): Promise<number> {
    if (!this.cobrosHabilitados) return 0;
    const filas = await this.dataSource.query(
      `SELECT id FROM suscripciones
        WHERE estado IN ('TRIAL','ACTIVE','PAST_DUE') ORDER BY id`,
    );
    let procesadas = 0;
    for (const { id } of filas) {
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
    let sinVerificar = false;
    try {
      await this.sincronizar(id);
    } catch (e) {
      sinVerificar = true;
      this.logger.warn(
        `Suscripción ${id} sin verificar: ${(e as Error).message}`,
      );
    }
    let f = await this.filaPorId(id);
    if (!f || esExenta(f)) return;
    const ahora = new Date();

    const cambiar = async (estado: EstadoSuscripcion, motivo: string) => {
      const corta = estado !== 'PAST_DUE';
      const fila = f!;
      await this.dataSource.transaction(async (em) => {
        await em.query(
          `UPDATE suscripciones
              SET estado = $2::text, fecha_actualizacion = NOW(),
                  periodo_actual_fin = CASE WHEN estado = 'TRIAL' AND $2::text = 'PAST_DUE'
                                            THEN fin_trial ELSE periodo_actual_fin END,
                  proximo_intento_cobro = CASE WHEN $3::boolean THEN NULL ELSE proximo_intento_cobro END,
                  acceso_cortado_en = CASE WHEN $3::boolean THEN COALESCE(acceso_cortado_en, NOW())
                                           ELSE acceso_cortado_en END
            WHERE id = $1`,
          [fila.id, estado, corta],
        );
        await this.evento(em, fila, estado, motivo);
      });
      this.invalidar(fila.condominio_id);
    };

    const vencido = (d: Date | null) => !!d && new Date(d) <= ahora;

    if (f.estado === 'TRIAL' && vencido(f.fin_trial)) {
      // sin pago autorizado: corte definitivo, sin gracia
      if (tieneTarjeta(f))
        await cambiar('PAST_DUE', 'Esperando el primer cobro');
      else await cambiar('EXPIRED', 'Prueba terminada sin pago');
    } else if (f.estado === 'ACTIVE' && vencido(f.periodo_actual_fin)) {
      if (f.cancelar_al_fin_periodo)
        await cambiar('CANCELLED', 'Cancelada al fin del periodo');
      else
        await cambiar('PAST_DUE', 'No ha llegado el cobro: periodo de gracia');
    } else if (f.estado === 'PAST_DUE') {
      if (f.cancelar_al_fin_periodo) {
        await cambiar('CANCELLED', 'Cancelada por el administrador');
      } else if (vencido(fechaCorte(f)) && !sinVerificar) {
        // detiene Mercado Pago antes de suspender: sin servicio no se cobra
        const mpId = this.idMp(f);
        if (mpId) await this.mp.cancelar(mpId);
        await this.dataSource.query(
          `UPDATE suscripciones SET tarjeta_registrada_en = NULL WHERE id = $1`,
          [f.id],
        );
        await cambiar('SUSPENDED', 'Terminó el periodo de gracia sin pago');
      }
    }

    f = (await this.filaPorId(id))!;
    await this.avisarPorCorreo(f);
  }

  /** Un correo por cada aviso (días antes del corte y cada día de gracia). */
  private async avisarPorCorreo(f: FilaSuscripcion) {
    if (!this.mail) return;
    const a = avisoTermino(f, true);
    // con cobro automático activo no hay corte que avisar
    if (!a || a.renovacion === 'AUTOMATICA') return;
    const marca = `AVISO:${a.clave}`;
    const ya = await this.dataSource.query(
      `SELECT 1 FROM suscripcion_eventos WHERE suscripcion_id = $1 AND motivo = $2`,
      [f.id, marca],
    );
    if (ya.length) return;
    const admins = await this.dataSource.query(
      `SELECT u.email FROM usuarios u
         JOIN usuario_condominio uc ON uc.usuario_id = u.id
        WHERE uc.condominio_id = $1 AND uc.activo AND u.activo AND u.rol::text = 'administrador'`,
      [f.condominio_id],
    );
    const cuando =
      a.dias_restantes === 0
        ? 'hoy'
        : a.dias_restantes === 1
          ? 'mañana'
          : `en ${a.dias_restantes} días`;
    let enviado = false;
    for (const { email } of admins) {
      const r = await this.mail.enviarPlataforma({
        para: email,
        asunto: `Registeria: el servicio se corta ${cuando}`,
        texto:
          `El acceso de tu comunidad a Registeria se corta ${cuando}.\n` +
          `Para continuar, activa el pago en ${this.frontUrl()}/suscripcion`,
      });
      enviado = enviado || r.ok;
    }
    if (enviado) await this.evento(this.dataSource.manager, f, f.estado, marca);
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
    if (e instanceof MpError) {
      this.logger.error(`Mercado Pago: ${e.message} (${e.http ?? '-'})`);
      return new ConflictException(
        'No se pudo contactar la pasarela de pagos. Intenta nuevamente en unos minutos.',
      );
    }
    return e as Error;
  }
}
