/** Lógica pura (sin BD ni red) de la suscripción: fácil de probar. */

export type EstadoSuscripcion =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'SUSPENDED'
  | 'CANCELLED'
  | 'EXPIRED';

export const DIAS_TRIAL = Number(process.env.SUSCRIPCION_DIAS_TRIAL || 14);
/** Días que se conservan los datos de un condominio tras el corte de acceso por falta de pago. */
export const DIAS_RETENCION_DATOS = (() => {
  const n = Number(process.env.SUSCRIPCION_DIAS_RETENCION);
  return process.env.SUSCRIPCION_DIAS_RETENCION?.trim() &&
    Number.isInteger(n) &&
    n > 0
    ? n
    : 14;
})();
/** Días de gracia de un plan pagado cuando no llega el cobro mensual. */
export const DIAS_GRACIA = 5;
/** El cron corre cada hora: se tolera ese desfase tras terminar la prueba antes de bloquear. */
export const HOLGURA_CRON_MS = 2 * 60 * 60 * 1000;
const MS_DIA = 24 * 60 * 60 * 1000;

export interface FilaSuscripcion {
  id: number;
  condominio_id: number;
  estado: EstadoSuscripcion;
  modalidad_registro: 'TRIAL' | 'PAGAR_AHORA';
  fin_trial: Date | null;
  periodo_actual_inicio: Date | null;
  periodo_actual_fin: Date | null;
  proximo_intento_cobro: Date | null;
  proveedor_cliente_id: string | null;
  tarjeta_marca: string | null;
  tarjeta_ultimos4: string | null;
  tarjeta_registrada_en: Date | null;
  intentos_cobro: number;
  cancelar_al_fin_periodo: boolean;
  precio_mensual: string | number | null;
  plan_codigo: string;
  plan_nombre: string;
}

export interface Acceso {
  bloqueado: boolean;
  codigo?: 'TARJETA_REQUERIDA' | 'TRIAL_VENCIDO' | 'SUSCRIPCION_INACTIVA';
  mensaje?: string;
}

export const tieneTarjeta = (f: FilaSuscripcion): boolean =>
  !!f.proveedor_cliente_id && !!f.tarjeta_registrada_en;

/** Suscripciones anteriores al cobro: ACTIVE, sin tarjeta, sin periodo ni cobro programado => exentas. */
export const esExenta = (f: FilaSuscripcion): boolean =>
  f.estado === 'ACTIVE' &&
  !f.proveedor_cliente_id &&
  !f.periodo_actual_fin &&
  !f.proximo_intento_cobro;

/** Decide si el condominio puede usar la plataforma. */
export function evaluarAcceso(
  f: FilaSuscripcion | null,
  ahora: Date = new Date(),
): Acceso {
  if (!f || esExenta(f)) return { bloqueado: false };

  const inactiva: Acceso = {
    bloqueado: true,
    codigo: 'SUSCRIPCION_INACTIVA',
    mensaje:
      'La suscripción de tu condominio está inactiva. El administrador debe regularizar el pago.',
  };
  switch (f.estado) {
    case 'TRIAL': {
      // Sin pago autorizado la prueba se corta exactamente al terminar.
      const fin = f.fin_trial ? new Date(f.fin_trial).getTime() : 0;
      const holgura = tieneTarjeta(f) ? HOLGURA_CRON_MS : 0;
      if (fin && fin + holgura < ahora.getTime()) {
        return {
          bloqueado: true,
          codigo: 'TRIAL_VENCIDO',
          mensaje: 'Tu prueba gratuita terminó. Activa tu plan para continuar.',
        };
      }
      return { bloqueado: false };
    }
    case 'ACTIVE':
      return { bloqueado: false };
    case 'PAST_DUE': {
      const corte = fechaCorte(f);
      return corte && corte.getTime() + HOLGURA_CRON_MS < ahora.getTime()
        ? inactiva
        : { bloqueado: false };
    }
    default:
      return inactiva;
  }
}

/** Momento en que se corta un plan pagado sin cobro: fin del periodo + gracia. */
export function fechaCorte(
  f: Pick<FilaSuscripcion, 'periodo_actual_fin'>,
): Date | null {
  return f.periodo_actual_fin
    ? new Date(new Date(f.periodo_actual_fin).getTime() + DIAS_GRACIA * MS_DIA)
    : null;
}

/** Suma un mes calendario sin desbordar (31 ene + 1 mes = 28/29 feb). */
export function sumarMes(d: Date): Date {
  const r = new Date(d.getTime());
  const dia = r.getDate();
  r.setDate(1);
  r.setMonth(r.getMonth() + 1);
  const ultimo = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(dia, ultimo));
  return r;
}

/**
 * Periodo que cubre un cobro exitoso. En renovaciones (ACTIVE/PAST_DUE) se encadena desde el fin del
 * periodo anterior para no desplazar la fecha de cobro; si el atraso es grande, parte desde hoy.
 */
export function calcularPeriodo(
  f: Pick<FilaSuscripcion, 'estado' | 'periodo_actual_fin'> & {
    fin_trial?: Date | null;
  },
  ahora: Date = new Date(),
): { desde: Date; hasta: Date } {
  let desde = ahora;
  // quien paga durante la prueba no pierde los días gratis que le quedan
  if (f.estado === 'TRIAL' && f.fin_trial) {
    const fin = new Date(f.fin_trial);
    if (fin > ahora) desde = fin;
  }
  if (
    (f.estado === 'ACTIVE' || f.estado === 'PAST_DUE') &&
    f.periodo_actual_fin
  ) {
    const fin = new Date(f.periodo_actual_fin);
    if (ahora.getTime() - fin.getTime() <= DIAS_GRACIA * MS_DIA) desde = fin;
  }
  return { desde, hasta: sumarMes(desde) };
}

/** Días antes del término del plan en que se avisa al administrador. */
export const DIAS_AVISO_TERMINO: readonly number[] = [5, 3, 2, 1, 0];

export interface AvisoTermino {
  /** Identifica este aviso (cambia con la fecha y los días): el front recuerda cuál se cerró. */
  clave: string;
  dias_restantes: number;
  tipo: 'PRUEBA' | 'PLAN' | 'GRACIA';
  fecha_termino: Date;
  /** AUTOMATICA: se cobrará solo; NO_RENUEVA: se canceló; PENDIENTE: no hay cobro programado. */
  renovacion: 'AUTOMATICA' | 'NO_RENUEVA' | 'PENDIENTE';
}

const diaChile = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Aviso de plan por terminar. Se cuentan días de calendario en Chile (no bloques de 24 h): un plan
 * que termina el día 30 avisa durante todo el 28 ("en 2 días") y todo el 29 ("mañana").
 */
export function avisoTermino(
  f: FilaSuscripcion,
  cobrosHabilitados: boolean,
  ahora: Date = new Date(),
): AvisoTermino | null {
  if (esExenta(f)) return null;
  const fin =
    f.estado === 'TRIAL'
      ? f.fin_trial
      : f.estado === 'ACTIVE'
        ? f.periodo_actual_fin
        : f.estado === 'PAST_DUE'
          ? fechaCorte(f)
          : null;
  if (!fin) return null;
  const termino = new Date(fin);
  // las fechas 'AAAA-MM-DD' se interpretan en UTC: la resta no sufre cambios de horario
  const dia = (d: Date) => Date.parse(diaChile.format(d));
  const dias = Math.round((dia(termino) - dia(ahora)) / MS_DIA);
  if (termino <= ahora) return null;
  // en la gracia se avisa todos los días
  if (f.estado !== 'PAST_DUE' && !DIAS_AVISO_TERMINO.includes(dias))
    return null;

  let renovacion: AvisoTermino['renovacion'] = 'PENDIENTE';
  if (cobrosHabilitados && f.estado !== 'PAST_DUE') {
    if (f.cancelar_al_fin_periodo) renovacion = 'NO_RENUEVA';
    else if (tieneTarjeta(f)) renovacion = 'AUTOMATICA';
  }
  return {
    clave: `${f.id}.${diaChile.format(termino)}.${dias}`,
    dias_restantes: dias,
    tipo:
      f.estado === 'TRIAL'
        ? 'PRUEBA'
        : f.estado === 'PAST_DUE'
          ? 'GRACIA'
          : 'PLAN',
    fecha_termino: termino,
    renovacion,
  };
}
