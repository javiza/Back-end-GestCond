import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WhatsAppService } from '../acceso/whatsapp.service';
import { ComunicacionesConfigService } from './comunicaciones-config.service';
import { MailService } from './mail.service';
import { NuevoCorreoDto } from './dto/comunicaciones.dto';

export type Canal = 'EMAIL' | 'WHATSAPP';

/** Bandeja de entrada y salida del condominio. */
@Injectable()
export class MensajesService {
  constructor(
    private readonly ds: DataSource,
    private readonly config: ComunicacionesConfigService,
    private readonly mail: MailService,
    private readonly wa: WhatsAppService,
  ) {}

  async listar(
    condominioId: number,
    canal: Canal | undefined,
    limite = 30,
    desde = 0,
  ) {
    const params: unknown[] = [condominioId];
    let filtro = '';
    if (canal) {
      params.push(canal);
      filtro = ` AND canal = $2`;
    }
    const [totales] = await this.ds.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE direccion = 'ENTRANTE' AND NOT leido)::int AS sin_leer
         FROM comunicacion_mensajes WHERE condominio_id = $1${filtro}`,
      params,
    );
    params.push(
      Math.min(Math.max(Math.trunc(limite) || 30, 1), 100),
      Math.max(Math.trunc(desde) || 0, 0),
    );
    const mensajes = await this.ds.query(
      `SELECT id, canal, direccion, contraparte, contraparte_nombre, asunto, cuerpo, estado,
              error, leido, fecha, en_respuesta_a
         FROM comunicacion_mensajes WHERE condominio_id = $1${filtro}
        ORDER BY fecha DESC, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { ...totales, mensajes };
  }

  private async cargar(condominioId: number, id: number) {
    const r = await this.ds.query(
      `SELECT * FROM comunicacion_mensajes WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId],
    );
    if (!r.length) throw new NotFoundException('Mensaje no encontrado.');
    return r[0];
  }

  async marcarLeido(condominioId: number, id: number) {
    await this.cargar(condominioId, id);
    await this.ds.query(
      `UPDATE comunicacion_mensajes SET leido = TRUE WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId],
    );
    return { ok: true };
  }

  async responder(
    condominioId: number,
    usuarioId: number,
    id: number,
    texto: string,
  ) {
    const original = await this.cargar(condominioId, id);
    if (original.direccion !== 'ENTRANTE') {
      throw new BadRequestException(
        'Solo se pueden responder mensajes recibidos.',
      );
    }
    let resultado: { id: number };
    if (original.canal === 'EMAIL') {
      const asunto: string = (
        /^re:/i.test(original.asunto ?? '')
          ? original.asunto
          : `Re: ${original.asunto ?? ''}`.trim()
      ).slice(0, 500);
      resultado = await this.enviarCorreo(
        condominioId,
        usuarioId,
        { para: original.contraparte, asunto, texto },
        { id: original.id, messageId: original.message_id },
      );
    } else {
      resultado = await this.responderWhatsApp(
        condominioId,
        usuarioId,
        original,
        texto,
      );
    }
    await this.marcarLeido(condominioId, id);
    return resultado;
  }

  async enviarCorreo(
    condominioId: number,
    usuarioId: number,
    dto: NuevoCorreoDto,
    respuesta?: { id: number; messageId: string | null },
  ) {
    const f = await this.config.fila(condominioId);
    const servidor = f?.email_activo ? this.mail.servidorDe(f) : null;
    if (!servidor) {
      throw new BadRequestException(
        'El envío de correo no está activado en la configuración.',
      );
    }
    const texto = f?.firma ? `${dto.texto}\n\n-- \n${f.firma}` : dto.texto;
    const r = await this.mail.enviar(servidor, {
      para: dto.para,
      asunto: dto.asunto,
      texto,
      enRespuestaA: respuesta?.messageId ?? undefined,
    });
    const fila = await this.registrarSalida(condominioId, usuarioId, {
      canal: 'EMAIL',
      contraparte: dto.para,
      asunto: dto.asunto,
      cuerpo: texto,
      proveedorId: r.messageId,
      enRespuestaA: respuesta?.id,
      error: r.ok ? null : r.error,
    });
    if (!r.ok) throw new BadRequestException(`No se pudo enviar: ${r.error}`);
    return fila;
  }

  private async responderWhatsApp(
    condominioId: number,
    usuarioId: number,
    original: any,
    texto: string,
  ) {
    const cred = await this.config.credencialesWhatsApp(condominioId);
    if (!cred || cred.condominioId !== condominioId) {
      throw new BadRequestException(
        'WhatsApp no está activado en la configuración de tu condominio.',
      );
    }
    // Meta solo permite texto libre durante las 24 h siguientes al último mensaje de la persona
    const [ventana] = await this.ds.query(
      `SELECT 1 FROM comunicacion_mensajes
        WHERE condominio_id = $1 AND canal = 'WHATSAPP' AND direccion = 'ENTRANTE'
          AND contraparte = $2 AND fecha > now() - interval '24 hours' LIMIT 1`,
      [condominioId, original.contraparte],
    );
    if (!ventana) {
      throw new BadRequestException(
        'Pasaron más de 24 horas desde su último mensaje: WhatsApp ya no permite responder con texto libre.',
      );
    }
    const r = await this.wa.enviar({
      condominioId,
      telefono: original.contraparte,
      texto,
    });
    const fila = await this.registrarSalida(condominioId, usuarioId, {
      canal: 'WHATSAPP',
      contraparte: original.contraparte,
      asunto: null,
      cuerpo: texto,
      proveedorId: r.messageId,
      enRespuestaA: original.id,
      error: r.ok ? null : r.error,
    });
    if (!r.ok) throw new BadRequestException(`No se pudo enviar: ${r.error}`);
    return fila;
  }

  private async registrarSalida(
    condominioId: number,
    usuarioId: number,
    m: {
      canal: Canal;
      contraparte: string;
      asunto: string | null;
      cuerpo: string;
      proveedorId?: string;
      enRespuestaA?: number;
      error?: string | null;
    },
  ): Promise<{ id: number }> {
    const [fila] = await this.ds.query(
      `INSERT INTO comunicacion_mensajes
         (condominio_id, canal, direccion, contraparte, asunto, cuerpo, proveedor_id,
          en_respuesta_a, estado, error, leido, creado_por)
       VALUES ($1,$2,'SALIENTE',$3,$4,$5,$6,$7,$8,$9,TRUE,$10)
       RETURNING id`,
      [
        condominioId,
        m.canal,
        m.contraparte,
        m.asunto,
        m.cuerpo,
        m.proveedorId ?? null,
        m.enRespuestaA ?? null,
        m.error ? 'FALLIDO' : 'ENVIADO',
        m.error?.slice(0, 500) ?? null,
        usuarioId,
      ],
    );
    return fila;
  }

  // ─────────────── eventos del webhook de WhatsApp ───────────────

  async whatsappRecibido(condominioId: number, m: any, nombre?: string) {
    const id = String(m?.id ?? '');
    const desde = String(m?.from ?? '').replace(/\D/g, '');
    if (!id || !desde) return;
    const texto: string =
      m?.text?.body ??
      m?.button?.text ??
      m?.interactive?.button_reply?.title ??
      m?.interactive?.list_reply?.title ??
      m?.[m?.type]?.caption ??
      `[${m?.type ?? 'mensaje'} recibido: ábrelo en WhatsApp]`;
    await this.ds.query(
      `INSERT INTO comunicacion_mensajes
         (condominio_id, canal, direccion, contraparte, contraparte_nombre, cuerpo,
          proveedor_id, estado, fecha)
       VALUES ($1,'WHATSAPP','ENTRANTE',$2,$3,$4,$5,'RECIBIDO',
               COALESCE(to_timestamp($6::double precision), now()))
       ON CONFLICT DO NOTHING`,
      [
        condominioId,
        `+${desde}`.slice(0, 255),
        nombre?.slice(0, 255) ?? null,
        String(texto).replaceAll('\u0000', '').slice(0, 8000),
        id.slice(0, 500),
        Number(m?.timestamp) || null,
      ],
    );
  }

  async whatsappEstado(
    condominioId: number,
    messageId: string,
    estado: string,
    error?: string,
  ) {
    const nuevo = (
      { delivered: 'ENTREGADO', read: 'LEIDO', failed: 'FALLIDO' } as Record<
        string,
        string
      >
    )[estado];
    if (!nuevo) return;
    await this.ds.query(
      `UPDATE comunicacion_mensajes SET estado = $3, error = $4
        WHERE condominio_id = $1 AND canal = 'WHATSAPP' AND direccion = 'SALIENTE'
          AND proveedor_id = $2 AND NOT (estado = 'LEIDO' AND $3 = 'ENTREGADO')`,
      [condominioId, messageId, nuevo, error?.slice(0, 500) ?? null],
    );
  }
}
