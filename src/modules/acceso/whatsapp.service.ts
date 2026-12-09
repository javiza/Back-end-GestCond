import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  ComunicacionesConfigService,
  credencialesDeEntorno,
} from '../comunicaciones/comunicaciones-config.service';
import { urlGraph } from '../comunicaciones/whatsapp-api';

export interface EnvioWhatsApp {
  /** Para usar el número propio del condominio, si lo tiene activo. */
  condominioId?: number;
  telefono: string; // E.164
  texto: string;
  /** Si se entregan, se envían botones Autorizar / Rechazar con estos identificadores. */
  botones?: { autorizarId: string; rechazarId: string };
}
export interface ResultadoEnvio {
  ok: boolean;
  messageId?: string;
  error?: string;
  /** Código de error de Meta (131047 = pasaron más de 24 h desde el último mensaje de la persona). */
  codigo?: number;
}

/** Mensaje de lista (hasta 10 opciones). Es texto libre: solo gratis/permitido dentro de las 24 h. */
export interface EnvioLista {
  condominioId?: number;
  telefono: string; // E.164
  texto: string;
  /** Texto del botón que abre la lista (máx. 20 caracteres). */
  boton: string;
  seccion: string;
  filas: { id: string; titulo: string; descripcion?: string }[];
}

/**
 * Proveedor de WhatsApp (Meta Cloud API). Usa el número configurado por el condominio en
 * "Configuración de comunicaciones" y, si no tiene, el de la plataforma (WHATSAPP_TOKEN y
 * WHATSAPP_PHONE_NUMBER_ID). Sin ninguno devuelve ok:false: el motor lo trata como notificación
 * FALLIDA y pasa al siguiente paso (llamada). Nunca lanza excepciones ni equivale a autorización.
 * La plantilla (2 botones de respuesta rápida) es obligatoria fuera de la ventana de 24 h.
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    @Optional() private readonly config?: ComunicacionesConfigService,
  ) {}

  /** Mensaje de lista con opciones (texto libre, sin plantilla: sin costo dentro de las 24 h). */
  async enviarLista(e: EnvioLista): Promise<ResultadoEnvio> {
    const cred = await this.credenciales(e.condominioId);
    if ('ok' in cred) return cred;
    return this.postear(cred, {
      messaging_product: 'whatsapp',
      to: e.telefono.replace('+', ''),
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: e.texto.slice(0, 1024) },
        action: {
          button: e.boton.slice(0, 20),
          sections: [
            {
              title: e.seccion.slice(0, 24),
              rows: e.filas.slice(0, 10).map((f) => ({
                id: f.id.slice(0, 200),
                title: f.titulo.slice(0, 24),
                ...(f.descripcion
                  ? { description: f.descripcion.slice(0, 72) }
                  : {}),
              })),
            },
          ],
        },
      },
    });
  }

  private async credenciales(
    condominioId?: number,
  ): Promise<
    NonNullable<ReturnType<typeof credencialesDeEntorno>> | ResultadoEnvio
  > {
    let cred: ReturnType<typeof credencialesDeEntorno>;
    try {
      cred = this.config
        ? await this.config.credencialesWhatsApp(condominioId)
        : credencialesDeEntorno();
    } catch (err: any) {
      this.logger.warn(`Configuración de WhatsApp: ${err?.message}`);
      return {
        ok: false,
        error: 'No se pudo leer la configuración de WhatsApp',
      };
    }
    if (!cred) {
      return { ok: false, error: 'Proveedor de WhatsApp no configurado' };
    }
    return cred;
  }

  async enviar(e: EnvioWhatsApp): Promise<ResultadoEnvio> {
    const cred = await this.credenciales(e.condominioId);
    if ('ok' in cred) return cred;
    const to = e.telefono.replace('+', '');
    const plantilla = cred.plantilla;
    let body: Record<string, unknown>;
    if (e.botones && plantilla) {
      body = {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: plantilla,
          language: { code: cred.idioma },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: e.texto }] },
            {
              type: 'button',
              sub_type: 'quick_reply',
              index: '0',
              parameters: [{ type: 'payload', payload: e.botones.autorizarId }],
            },
            {
              type: 'button',
              sub_type: 'quick_reply',
              index: '1',
              parameters: [{ type: 'payload', payload: e.botones.rechazarId }],
            },
          ],
        },
      };
    } else if (e.botones) {
      body = {
        messaging_product: 'whatsapp',
        to,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: e.texto },
          action: {
            buttons: [
              {
                type: 'reply',
                reply: { id: e.botones.autorizarId, title: 'Autorizar' },
              },
              {
                type: 'reply',
                reply: { id: e.botones.rechazarId, title: 'Rechazar' },
              },
            ],
          },
        },
      };
    } else {
      body = {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: e.texto },
      };
    }
    return this.postear(cred, body);
  }

  private async postear(
    cred: NonNullable<ReturnType<typeof credencialesDeEntorno>>,
    body: Record<string, unknown>,
  ): Promise<ResultadoEnvio> {
    try {
      const resp = await fetch(urlGraph(`${cred.phoneNumberId}/messages`), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cred.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      const json: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          ok: false,
          error: `HTTP ${resp.status}: ${json?.error?.message ?? 'error del proveedor'}`,
          codigo: Number(json?.error?.code) || undefined,
        };
      }
      const id = json?.messages?.[0]?.id as string | undefined;
      return id
        ? { ok: true, messageId: id }
        : { ok: false, error: 'Respuesta sin id de mensaje' };
    } catch (err: any) {
      this.logger.warn(`Fallo al enviar WhatsApp: ${err?.message}`);
      return { ok: false, error: err?.message ?? 'Error de red' };
    }
  }

  /** Verifica X-Hub-Signature-256 contra el cuerpo crudo. Sin secreto configurado => rechaza. */
  firmaValida(
    rawBody: Buffer | undefined,
    cabecera: string | undefined,
    secreto: string | undefined = process.env.WHATSAPP_APP_SECRET,
  ) {
    if (!secreto || !rawBody || !cabecera?.startsWith('sha256=')) return false;
    const esperado = createHmac('sha256', secreto).update(rawBody).digest();
    const recibido = Buffer.from(cabecera.slice(7), 'hex');
    return (
      recibido.length === esperado.length && timingSafeEqual(recibido, esperado)
    );
  }
}
