export type TipoPaso =
  | 'WHATSAPP_PRINCIPAL'
  | 'LLAMADA_PRINCIPAL'
  | 'WHATSAPP_SEGUNDO'
  | 'LLAMADA_SEGUNDO';

export interface Paso {
  tipo: TipoPaso;
  espera_seg: number;
}

export type AccionSinRespuesta =
  | 'DENEGAR'
  | 'ESCALAR_ADMIN'
  | 'EXCEPCION_GUARDIA';
export type TratamientoRechazo = 'DENEGAR' | 'DENEGAR_NOTIFICAR_ADMIN';

export type EstadoSolicitud =
  | 'PENDIENTE'
  | 'AUTORIZADA'
  | 'RECHAZADA'
  | 'SIN_RESPUESTA'
  | 'EXCEPCION'
  | 'DENEGADA'
  | 'INGRESADA'
  | 'CANCELADA';

export const ESTADOS_FINALES: EstadoSolicitud[] = [
  'RECHAZADA',
  'DENEGADA',
  'INGRESADA',
  'CANCELADA',
];
/** Estados desde los que el guardia puede registrar el ingreso. */
export const ESTADOS_HABILITAN_INGRESO: EstadoSolicitud[] = [
  'AUTORIZADA',
  'EXCEPCION',
];
/** Estados en los que todavía se espera una decisión. */
export const ESTADOS_ABIERTOS: EstadoSolicitud[] = [
  'PENDIENTE',
  'SIN_RESPUESTA',
];

export type TipoEvento =
  | 'VISITA_REGISTRADA'
  | 'AUTORIZACION_ANTICIPADA'
  | 'NOTIFICACION_GENERADA'
  | 'NOTIFICACION_ENVIADA'
  | 'NOTIFICACION_ENTREGADA'
  | 'NOTIFICACION_FALLIDA'
  | 'CONTACTO_TELEFONICO'
  | 'SEGUNDO_RESPONSABLE_CONTACTADO'
  | 'AUTORIZACION_RECIBIDA'
  | 'RECHAZO_RECIBIDO'
  | 'TIEMPO_ESPERA_AGOTADO'
  | 'CONTINGENCIA_APLICADA'
  | 'EXCEPCION_GUARDIA'
  | 'EMERGENCIA_DECLARADA'
  | 'DECISION_ADMIN'
  | 'ALERTA_ADMIN'
  | 'RESPUESTA_TARDIA_IGNORADA'
  | 'INGRESO_REGISTRADO'
  | 'INGRESO_RECHAZADO'
  | 'SOLICITUD_CANCELADA';

export type ActorTipo =
  | 'SISTEMA'
  | 'GUARDIA'
  | 'ADMINISTRADOR'
  | 'RESPONSABLE'
  | 'PROVEEDOR';

export interface Actor {
  tipo: ActorTipo;
  usuarioId?: number | null;
  nombre?: string | null;
}

export const ACTOR_SISTEMA: Actor = { tipo: 'SISTEMA' };

export interface ConfigAcceso {
  usar_whatsapp: boolean;
  usar_llamada: boolean;
  espera_whatsapp_seg: number;
  espera_llamada_seg: number;
  usa_segundo_responsable: boolean;
  accion_sin_respuesta: AccionSinRespuesta;
  tratamiento_rechazo: TratamientoRechazo;
  exigir_autorizacion_previa: boolean;
  tipos_exigidos: string[];
  emergencia_habilitada: boolean;
  emergencia_ingreso_inmediato: boolean;
  emergencia_instrucciones: string | null;
  emergencia_contactos: { nombre: string; telefono: string }[];
  instrucciones_guardia: string | null;
}

export const CONFIG_POR_DEFECTO: ConfigAcceso = {
  usar_whatsapp: true,
  usar_llamada: true,
  espera_whatsapp_seg: 120,
  espera_llamada_seg: 120,
  usa_segundo_responsable: false,
  accion_sin_respuesta: 'DENEGAR',
  tratamiento_rechazo: 'DENEGAR',
  exigir_autorizacion_previa: false,
  tipos_exigidos: ['visita', 'delivery'],
  emergencia_habilitada: false,
  emergencia_ingreso_inmediato: false,
  emergencia_instrucciones: null,
  emergencia_contactos: [],
  instrucciones_guardia: null,
};

/**
 * Plan de contacto: es una función PURA de la configuración y de los contactos disponibles.
 * Nunca incluye un paso "autorizar": quedarse sin pasos significa SIN_RESPUESTA, jamás autorización.
 */
export function construirPlan(
  cfg: Pick<
    ConfigAcceso,
    | 'usar_whatsapp'
    | 'usar_llamada'
    | 'espera_whatsapp_seg'
    | 'espera_llamada_seg'
    | 'usa_segundo_responsable'
  >,
  contactos: { principal: boolean; segundo: boolean },
): Paso[] {
  const plan: Paso[] = [];
  const agregar = (suf: 'PRINCIPAL' | 'SEGUNDO') => {
    if (cfg.usar_whatsapp)
      plan.push({
        tipo: `WHATSAPP_${suf}`,
        espera_seg: cfg.espera_whatsapp_seg,
      });
    if (cfg.usar_llamada)
      plan.push({
        tipo: `LLAMADA_${suf}`,
        espera_seg: cfg.espera_llamada_seg,
      });
  };
  if (contactos.principal) agregar('PRINCIPAL');
  if (cfg.usa_segundo_responsable && contactos.segundo) agregar('SEGUNDO');
  return plan;
}

export const esPasoWhatsApp = (p: Paso) => p.tipo.startsWith('WHATSAPP_');
export const esPasoLlamada = (p: Paso) => p.tipo.startsWith('LLAMADA_');
export const rolDelPaso = (p: Paso): 'PRINCIPAL' | 'SEGUNDO' =>
  p.tipo.endsWith('SEGUNDO') ? 'SEGUNDO' : 'PRINCIPAL';

/** ¿Venció el paso actual? (segundos restantes <= 0) */
export function segundosRestantes(
  paso: Paso | undefined,
  pasoIniciadoEn: Date,
  ahora: Date,
): number | null {
  if (!paso) return null;
  return Math.ceil(
    paso.espera_seg - (ahora.getTime() - pasoIniciadoEn.getTime()) / 1000,
  );
}

/** Normaliza teléfonos chilenos y E.164. Devuelve null si no es utilizable. */
export function normalizarTelefono(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  let t = raw.replace(/[\s().-]/g, '');
  if (/^9\d{8}$/.test(t)) t = '+56' + t;
  else if (/^56\d{9}$/.test(t)) t = '+' + t;
  return /^\+[1-9]\d{7,14}$/.test(t) ? t : null;
}

export function enmascararTelefono(t: string | null | undefined) {
  if (!t) return null;
  return t.slice(0, 3) + '*'.repeat(Math.max(t.length - 6, 0)) + t.slice(-3);
}
