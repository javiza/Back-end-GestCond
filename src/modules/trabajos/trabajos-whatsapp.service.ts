import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { WhatsAppService } from '../acceso/whatsapp.service';
import { ComunicacionesConfigService } from '../comunicaciones/comunicaciones-config.service';

/** Código de Meta: pasaron más de 24 h desde el último mensaje de la persona. */
const VENTANA_CERRADA = 131047;
/** Minutos después de la hora de término en que se recuerda al trabajador (una sola vez). */
const MIN_RECORDATORIO = 15;
const PREFIJO = 'TRAB';

const ETIQUETA: Record<string, string> = {
  TERMINADO: 'Terminado',
  PENDIENTE: 'Queda pendiente',
  NO_TERMINADO: 'No se terminó',
  NO_REALIZADO: 'No se realizó',
};

interface FilaTrabajo {
  id: number;
  condominio_id: number;
  trabajo_realizado: string;
  fecha_inicio: Date;
  fecha_termino: Date | null;
  token: string | null;
  estado: string;
  nombre: string;
  telefono: string | null;
  ventana: boolean;
}

/**
 * Avisos de trabajos por WhatsApp sin plantillas:
 *  - Meta cobra el texto libre y las listas sobre 1.000 mensajes mensuales por número, y solo se
 *    pueden enviar durante las 24 h siguientes a un mensaje del trabajador.
 *  - Si la ventana está cerrada el aviso queda PENDIENTE y se entrega solo cuando el trabajador
 *    escribe cualquier mensaje al número del condominio (el panel muestra un enlace para pedírselo).
 *  - El trabajador responde con una lista (Terminado / Queda pendiente / No se terminó / No se
 *    realizó) y después escribe una observación.
 */
@Injectable()
export class TrabajosWhatsappService {
  private readonly logger = new Logger(TrabajosWhatsappService.name);
  private procesando = false;

  constructor(
    private readonly ds: DataSource,
    private readonly wa: WhatsAppService,
    private readonly config: ComunicacionesConfigService,
  ) {}

  // ───────────────────────────── envío ─────────────────────────────

  private async cargar(
    condominioId: number,
    id: number,
  ): Promise<FilaTrabajo | null> {
    const r: FilaTrabajo[] = await this.ds.query(
      `SELECT t.id, t.condominio_id, t.trabajo_realizado, t.fecha_inicio, t.fecha_termino,
              t.token, t.estado, p.nombre, p.telefono,
              COALESCE(p.wa_ultimo_mensaje > now() - interval '24 hours', FALSE) AS ventana
         FROM trabajos t
         JOIN personal_interno p ON p.id = t.id_personal_interno
        WHERE t.id = $1 AND t.condominio_id = $2`,
      [id, condominioId],
    );
    return r[0] ?? null;
  }

  private fecha(d: Date | null): string {
    if (!d) return 'sin definir';
    return new Intl.DateTimeFormat('es-CL', {
      timeZone: process.env.TZ_CONDOMINIO || 'America/Santiago',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(d));
  }

  private async marcarAviso(
    id: number,
    estado: 'PENDIENTE' | 'ENVIADO' | 'FALLIDO' | 'SIN_TELEFONO',
    extra: { error?: string; messageId?: string } = {},
  ) {
    await this.ds.query(
      `UPDATE trabajos
          SET aviso_estado = $2,
              aviso_error = $3,
              aviso_enviado_en = CASE WHEN $2 = 'ENVIADO' THEN now() ELSE aviso_enviado_en END,
              wa_message_id = COALESCE($4, wa_message_id)
        WHERE id = $1`,
      [id, estado, extra.error?.slice(0, 500) ?? null, extra.messageId ?? null],
    );
  }

  /**
   * Avisa (o recuerda) un trabajo al trabajador. Nunca lanza: el resultado queda en
   * trabajos.aviso_estado para que el administrador lo vea.
   */
  async avisar(
    condominioId: number,
    id: number,
    opciones: { recordatorio?: boolean } = {},
  ): Promise<void> {
    try {
      const t = await this.cargar(condominioId, id);
      if (!t) return;
      if (!t.telefono) {
        await this.marcarAviso(id, 'SIN_TELEFONO');
        return;
      }
      // Solo se usa el número del propio condominio: si no, las respuestas no se podrían atribuir.
      const cred = await this.config.credencialesWhatsApp(condominioId);
      if (!cred || cred.condominioId !== condominioId) {
        await this.marcarAviso(id, 'FALLIDO', {
          error: 'WhatsApp no está activado en la configuración de la comunidad',
        });
        return;
      }
      if (!t.ventana) {
        // Fuera de las 24 h solo se podría enviar una plantilla (de pago): queda en espera.
        await this.marcarAviso(id, 'PENDIENTE');
        return;
      }
      const texto = opciones.recordatorio
        ? `⏰ *Recordatorio*\nEl trabajo «${t.trabajo_realizado}» debía terminar el ${this.fecha(t.fecha_termino)}.\n¿Cómo quedó? Toca *Responder* y elige una opción.`
        : `📋 *Nuevo trabajo asignado*\nHola ${t.nombre}, se te asignó:\n• *Trabajo:* ${t.trabajo_realizado}\n• *Inicio:* ${this.fecha(t.fecha_inicio)}\n• *Término:* ${this.fecha(t.fecha_termino)}\n\nCuando lo hayas realizado, toca *Responder* e informa cómo quedó.`;
      const r = await this.wa.enviarLista({
        condominioId,
        telefono: t.telefono,
        texto,
        boton: 'Responder',
        seccion: '¿Cómo quedó?',
        filas: Object.entries(ETIQUETA).map(([est, titulo]) => ({
          id: `${PREFIJO}|${t.token}|${est}`,
          titulo,
        })),
      });
      if (r.ok) {
        await this.marcarAviso(id, 'ENVIADO', { messageId: r.messageId });
        await this.registrarSalida(
          condominioId,
          t.telefono,
          texto,
          r.messageId,
        );
      } else if (r.codigo === VENTANA_CERRADA) {
        await this.marcarAviso(id, 'PENDIENTE');
      } else {
        await this.marcarAviso(id, 'FALLIDO', { error: r.error });
      }
    } catch (e: any) {
      this.logger.error(`Aviso de trabajo ${id}: ${e?.message}`);
      await this.marcarAviso(id, 'FALLIDO', {
        error: e?.message ?? 'Error inesperado',
      }).catch(() => undefined);
    }
  }

  /** Deja el aviso en la bandeja de comunicaciones (permite seguir entregado/leído). */
  private async registrarSalida(
    condominioId: number,
    telefono: string,
    cuerpo: string,
    proveedorId?: string,
  ) {
    await this.ds
      .query(
        `INSERT INTO comunicacion_mensajes
           (condominio_id, canal, direccion, contraparte, cuerpo, proveedor_id, estado, leido)
         VALUES ($1,'WHATSAPP','SALIENTE',$2,$3,$4,'ENVIADO',TRUE)
         ON CONFLICT DO NOTHING`,
        [condominioId, telefono, cuerpo.slice(0, 8000), proveedorId ?? null],
      )
      .catch(() => undefined);
  }

  private async texto(condominioId: number, telefono: string, texto: string) {
    const r = await this.wa.enviar({ condominioId, telefono, texto });
    if (r.ok)
      await this.registrarSalida(condominioId, telefono, texto, r.messageId);
  }

  // ───────────────────── mensajes que llegan del trabajador ─────────────────────

  /**
   * Procesa un mensaje entrante del webhook. Devuelve true si era del flujo de trabajos (respuesta
   * de estado u observación) y no debe pasar a la bandeja. Si el número es de un trabajador y
   * escribió, la ventana de 24 h queda abierta y se entregan sus avisos pendientes.
   */
  async alRecibir(condominioId: number, m: any): Promise<boolean> {
    try {
      const desde = String(m?.from ?? '').replace(/\D/g, '');
      if (!desde) return false;
      const personal: { id: number }[] = await this.ds.query(
        `UPDATE personal_interno SET wa_ultimo_mensaje = now()
          WHERE condominio_id = $1 AND activo
            AND regexp_replace(COALESCE(telefono, ''), '\\D', '', 'g') = $2
        RETURNING id`,
        [condominioId, desde],
      );
      if (!personal.length) return false;
      const ids = personal.map((p) => p.id);
      const telefono = `+${desde}`;

      const respuesta: string | undefined =
        m?.interactive?.list_reply?.id ??
        m?.interactive?.button_reply?.id ??
        m?.button?.payload;
      let manejado = false;
      if (
        typeof respuesta === 'string' &&
        respuesta.startsWith(`${PREFIJO}|`)
      ) {
        await this.registrarEstado(condominioId, ids, telefono, respuesta);
        manejado = true;
      } else if (m?.type === 'text' && typeof m?.text?.body === 'string') {
        manejado = await this.guardarObservacion(
          condominioId,
          ids,
          telefono,
          m.text.body,
        );
      }
      await this.entregarPendientes(condominioId, ids);
      return manejado;
    } catch (e: any) {
      this.logger.error(`Mensaje de trabajador: ${e?.message}`);
      return false;
    }
  }

  private async registrarEstado(
    condominioId: number,
    personalIds: number[],
    telefono: string,
    respuesta: string,
  ) {
    const [, token, estado] = respuesta.split('|');
    if (!token || !ETIQUETA[estado]) return;
    // Meta puede reenviar el mismo evento: si ese estado ya está registrado, no se borra la observación
    const repetido: unknown[] = await this.ds.query(
      `SELECT 1 FROM trabajos
        WHERE token = $1 AND condominio_id = $2 AND id_personal_interno = ANY($3::int[])
          AND estado = $4`,
      [token, condominioId, personalIds, estado],
    );
    if (repetido?.length) return;
    const r: { id: number; trabajo_realizado: string }[] = await this.ds.query(
      `UPDATE trabajos
          SET estado = $3, fecha_respuesta = now(), esperando_observacion = TRUE,
              observacion_trabajador = NULL
        WHERE token = $1 AND condominio_id = $2 AND id_personal_interno = ANY($4::int[])
      RETURNING id, trabajo_realizado`,
      [token, condominioId, estado, personalIds],
    );
    if (!r.length) {
      await this.texto(
        condominioId,
        telefono,
        'No encontré ese trabajo. Si ya no corresponde, ignora el mensaje.',
      );
      return;
    }
    await this.texto(
      condominioId,
      telefono,
      `✅ Registré *${ETIQUETA[estado]}* para «${r[0].trabajo_realizado}».\n¿Quieres agregar una observación? Escríbela ahora, o responde *no*.`,
    );
  }

  private async guardarObservacion(
    condominioId: number,
    personalIds: number[],
    telefono: string,
    texto: string,
  ): Promise<boolean> {
    const limpio = texto.replaceAll('\u0000', '').trim();
    if (!limpio) return false;
    const sinObs = /^(no|nada|ninguna|sin observaci[oó]n)[.!]?$/i.test(limpio);
    const r: { id: number }[] = await this.ds.query(
      `UPDATE trabajos
          SET observacion_trabajador = $3, esperando_observacion = FALSE
        WHERE id = (
          SELECT id FROM trabajos
           WHERE condominio_id = $1 AND id_personal_interno = ANY($2::int[])
             AND esperando_observacion AND fecha_respuesta > now() - interval '2 hours'
           ORDER BY fecha_respuesta DESC LIMIT 1)
      RETURNING id`,
      [condominioId, personalIds, sinObs ? null : limpio.slice(0, 1000)],
    );
    if (!r.length) return false;
    await this.texto(
      condominioId,
      telefono,
      sinObs ? 'Listo, gracias.' : 'Gracias, tu observación quedó registrada.',
    );
    return true;
  }

  /** La ventana se abrió: se entregan los avisos que estaban esperando (máx. 5 por mensaje). */
  private async entregarPendientes(
    condominioId: number,
    personalIds: number[],
  ) {
    const r: { id: number }[] = await this.ds.query(
      `SELECT id FROM trabajos
        WHERE condominio_id = $1 AND id_personal_interno = ANY($2::int[])
          AND aviso_estado = 'PENDIENTE' AND estado = 'ASIGNADO'
        ORDER BY id LIMIT 5`,
      [condominioId, personalIds],
    );
    for (const t of r) await this.avisar(condominioId, t.id);
  }

  /** Estado de entrega que informa Meta: si el aviso falló por la ventana, vuelve a PENDIENTE. */
  async estadoDeMensaje(
    condominioId: number,
    messageId: string,
    estado: string,
    codigo?: number,
    error?: string,
  ) {
    if (estado !== 'failed') return;
    await this.ds.query(
      `UPDATE trabajos
          SET aviso_estado = $3, aviso_error = $4
        WHERE condominio_id = $1 AND wa_message_id = $2 AND aviso_estado = 'ENVIADO'`,
      [
        condominioId,
        messageId,
        codigo === VENTANA_CERRADA ? 'PENDIENTE' : 'FALLIDO',
        codigo === VENTANA_CERRADA ? null : (error?.slice(0, 500) ?? null),
      ],
    );
  }

  // ───────────────────────────── recordatorios ─────────────────────────────

  /** Una vez por trabajo, si el trabajador no respondió pasada la hora de término (y hay ventana abierta). */
  @Interval(60_000)
  async tick() {
    if (this.procesando) return;
    this.procesando = true;
    try {
      const filas: Pick<
        FilaTrabajo,
        'id' | 'condominio_id' | 'fecha_termino'
      >[] = await this.ds.query(
        `SELECT t.id, t.condominio_id, t.fecha_termino
             FROM trabajos t
             JOIN personal_interno p ON p.id = t.id_personal_interno
            WHERE t.estado = 'ASIGNADO' AND t.aviso_estado = 'ENVIADO'
              AND NOT t.recordatorio_enviado AND t.fecha_termino IS NOT NULL
              AND p.wa_ultimo_mensaje > now() - interval '24 hours'`,
      );
      const ahora = Date.now();
      for (const f of filas) {
        // Comparación en JS: fecha_termino es "timestamp" sin zona horaria.
        const vence = new Date(f.fecha_termino!).getTime();
        if (
          ahora < vence + MIN_RECORDATORIO * 60_000 ||
          ahora > vence + 24 * 3_600_000
        )
          continue;
        await this.ds.query(
          `UPDATE trabajos SET recordatorio_enviado = TRUE WHERE id = $1`,
          [f.id],
        );
        await this.avisar(f.condominio_id, f.id, { recordatorio: true });
      }
    } catch (e: any) {
      this.logger.error(`Recordatorios de trabajos: ${e?.message}`);
    } finally {
      this.procesando = false;
    }
  }
}
