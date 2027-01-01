import { Injectable, Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { DataSource } from 'typeorm';
import { ESTADOS_CONDOMINIO_BLOQUEADOS } from '../../common/tenant/membresia';
import {
  ComunicacionesConfigService,
  FilaComunicaciones,
  Seguridad,
} from './comunicaciones-config.service';
import { PUERTOS_SMTP, resolverDestino } from './red-segura';

export interface ServidorSmtp {
  host: string;
  puerto: number;
  seguridad: Seguridad;
  usuario?: string | null;
  password?: string | null;
  remitenteNombre?: string | null;
  remitenteEmail: string;
  responderA?: string | null;
  /** true: lo escribió un administrador de condominio y hay que validar el destino. */
  validarDestino: boolean;
}

export interface Correo {
  para: string;
  asunto: string;
  texto: string;
  enRespuestaA?: string;
  adjuntos?: { nombre: string; contenido: Buffer }[];
}

export interface ResultadoCorreo {
  ok: boolean;
  messageId?: string;
  error?: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly config: ComunicacionesConfigService,
  ) {}

  /** Servidor propio del condominio, si tiene los datos mínimos. */
  servidorDe(f: FilaComunicaciones | null): ServidorSmtp | null {
    if (!f?.smtp_host || !f.remitente_email) return null;
    const password = this.config.secreto(f, 'smtp_password');
    if (f.smtp_usuario && !password) return null;
    return {
      host: f.smtp_host,
      puerto: f.smtp_puerto,
      seguridad: f.smtp_seguridad,
      usuario: f.smtp_usuario,
      password,
      remitenteNombre: f.remitente_nombre,
      remitenteEmail: f.remitente_email,
      responderA: f.responder_a,
      validarDestino: true,
    };
  }

  /** Servidor de la plataforma (variables SMTP_*). */
  servidorPlataforma(): ServidorSmtp | null {
    const host = process.env.SMTP_HOST;
    const remitente = process.env.SMTP_FROM || process.env.SMTP_USER;
    if (!host || !remitente) return null;
    const puerto = Number(process.env.SMTP_PORT || 587);
    return {
      host,
      puerto,
      seguridad:
        (process.env.SMTP_SECURITY as Seguridad) ||
        (puerto === 465 ? 'SSL' : 'STARTTLS'),
      usuario: process.env.SMTP_USER,
      password: process.env.SMTP_PASSWORD,
      remitenteNombre: process.env.SMTP_FROM_NAME || 'REGISTERIA',
      remitenteEmail: remitente,
      validarDestino: false,
    };
  }

  /** Respaldo de la plataforma mediante Resend API (HTTPS; no usa puertos SMTP). */
  private async enviarResend(c: Correo): Promise<ResultadoCorreo> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.RESEND_FROM?.trim();
    if (!apiKey || !from) {
      return {
        ok: false,
        error: 'Resend no está configurado (RESEND_API_KEY / RESEND_FROM).',
      };
    }

    try {
      const respuesta = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [c.para],
          subject: c.asunto,
          text: c.texto,
          ...(c.adjuntos?.length
            ? {
                attachments: c.adjuntos.map((a) => ({
                  filename: a.nombre,
                  content: a.contenido.toString('base64'),
                })),
              }
            : {}),
          ...(c.enRespuestaA
            ? {
                headers: {
                  'In-Reply-To': c.enRespuestaA,
                  References: c.enRespuestaA,
                },
              }
            : {}),
          ...(process.env.RESEND_REPLY_TO?.trim()
            ? { reply_to: process.env.RESEND_REPLY_TO.trim() }
            : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const cuerpo = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) {
        const detalle =
          typeof cuerpo?.message === 'string'
            ? cuerpo.message
            : `HTTP ${respuesta.status}`;
        this.logger.warn(`Resend rechazó el correo: ${detalle.slice(0, 300)}`);
        return { ok: false, error: `Resend: ${detalle.slice(0, 300)}` };
      }
      return { ok: true, messageId: cuerpo?.id };
    } catch (e: any) {
      const error = String(e?.message ?? 'Error de conexión con Resend').slice(
        0,
        300,
      );
      this.logger.warn(`No se pudo enviar correo mediante Resend: ${error}`);
      return { ok: false, error };
    }
  }

  async enviar(s: ServidorSmtp, c: Correo): Promise<ResultadoCorreo> {
    try {
      const destino = s.validarDestino
        ? await resolverDestino(s.host, s.puerto, PUERTOS_SMTP, s.seguridad)
        : { host: s.host, servername: undefined };
      const transporte = createTransport({
        host: destino.host,
        port: s.puerto,
        secure: s.seguridad === 'SSL',
        requireTLS: s.seguridad === 'STARTTLS',
        ignoreTLS: s.seguridad === 'NINGUNA',
        auth: s.usuario
          ? { user: s.usuario, pass: s.password ?? '' }
          : undefined,
        tls: destino.servername
          ? { servername: destino.servername }
          : undefined,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      try {
        const info = await transporte.sendMail({
          from: {
            name: s.remitenteNombre || '',
            address: s.remitenteEmail,
          },
          // Como objeto: un texto con comas no se convierte en varios destinatarios
          to: { name: '', address: c.para },
          replyTo: s.responderA || undefined,
          subject: c.asunto,
          text: c.texto,
          inReplyTo: c.enRespuestaA,
          references: c.enRespuestaA,
          attachments: c.adjuntos?.map((a) => ({
            filename: a.nombre,
            content: a.contenido,
          })),
        });
        return { ok: true, messageId: info.messageId };
      } finally {
        transporte.close();
      }
    } catch (e: any) {
      const error = String(
        e?.response?.message ?? e?.message ?? 'Error al enviar',
      ).slice(0, 400);
      this.logger.warn(`No se pudo enviar correo: ${error}`);
      return { ok: false, error };
    }
  }

  /**
   * Correo del sistema para una persona (códigos de verificación, avisos de seguridad).
   *
   * El servidor de un condominio solo se usa si esa persona pertenece ÚNICAMENTE a ese condominio:
   * quien controla el servidor puede leer el código, así que el administrador de un condominio no
   * debe recibir los de cuentas compartidas con otros ni los del super administrador. Si no hay
   * servidor propio o falla, se usa el de la plataforma.
   */
  async enviarAUsuario(usuarioId: number, c: Correo): Promise<ResultadoCorreo> {
    const servidores: ServidorSmtp[] = [];
    // Cuentan TODAS las membresías activas, aunque el otro condominio esté suspendido
    const condominios: { condominio_id: number; habilitado: boolean }[] =
      await this.ds.query(
        `SELECT uc.condominio_id, co.estado <> ALL($2::text[]) AS habilitado
           FROM usuario_condominio uc
           JOIN condominios co ON co.id = uc.condominio_id
           JOIN usuarios u ON u.id = uc.usuario_id
          WHERE uc.usuario_id = $1 AND uc.activo = TRUE AND u.rol::text <> 'super_admin'`,
        [usuarioId, ESTADOS_CONDOMINIO_BLOQUEADOS],
      );
    if (condominios.length === 1 && condominios[0].habilitado) {
      const f = await this.config.fila(condominios[0].condominio_id);
      const propio = f?.email_activo ? this.servidorDe(f) : null;
      if (propio) servidores.push(propio);
    }
    const plataforma = this.servidorPlataforma();
    if (plataforma) servidores.push(plataforma);

    let resultado: ResultadoCorreo = {
      ok: false,
      error: 'No hay un servidor de correo configurado.',
    };
    for (const s of servidores) {
      resultado = await this.enviar(s, c);
      if (resultado.ok) return resultado;
    }

    // Resend es el respaldo final de la plataforma: funciona por HTTPS en Render Free.
    const resend = await this.enviarResend(c);
    if (resend.ok) return resend;
    if (resend.error?.includes('no está configurado')) return resultado;
    return resend;
  }
  /** Envío institucional para formularios públicos (sin sesión ni servidor SMTP del condominio). */
  async enviarPlataforma(c: Correo): Promise<ResultadoCorreo> {
    const plataforma = this.servidorPlataforma();
    if (plataforma) {
      const resultado = await this.enviar(plataforma, c);
      if (resultado.ok) return resultado;
    }
    return this.enviarResend(c);
  }
}
