import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { cifrar, descifrar } from './secretos';
import { PUERTOS_IMAP, PUERTOS_SMTP, resolverDestino } from './red-segura';
import { GuardarCorreoDto, GuardarWhatsAppDto } from './dto/comunicaciones.dto';
import { urlGraph } from './whatsapp-api';

export type Seguridad = 'SSL' | 'STARTTLS' | 'NINGUNA';

export interface FilaComunicaciones {
  condominio_id: number;
  email_activo: boolean;
  smtp_host: string | null;
  smtp_puerto: number;
  smtp_seguridad: Seguridad;
  smtp_usuario: string | null;
  smtp_password_enc: string | null;
  remitente_nombre: string | null;
  remitente_email: string | null;
  responder_a: string | null;
  firma: string | null;
  imap_activo: boolean;
  imap_host: string | null;
  imap_puerto: number;
  imap_seguridad: Seguridad;
  imap_usuario: string | null;
  imap_password_enc: string | null;
  imap_carpeta: string;
  imap_uidvalidity: string | null;
  imap_ultimo_uid: string;
  imap_ultima_sync: Date | null;
  imap_ultimo_error: string | null;
  wa_activo: boolean;
  wa_phone_number_id: string | null;
  wa_business_account_id: string | null;
  wa_numero_visible: string | null;
  wa_token_enc: string | null;
  wa_app_secret_enc: string | null;
  wa_verify_token_enc: string | null;
  wa_plantilla: string | null;
  wa_plantilla_idioma: string;
  actualizado_en: Date;
}

export interface CredencialesWhatsApp {
  /** null = número de la plataforma (variables de entorno). */
  condominioId: number | null;
  token: string;
  phoneNumberId: string;
  plantilla?: string;
  idioma: string;
}

type CampoSecreto =
  | 'smtp_password'
  | 'imap_password'
  | 'wa_token'
  | 'wa_app_secret'
  | 'wa_verify_token';

/** Configuración de comunicaciones por condominio. TODA consulta lleva condominio_id. */
@Injectable()
export class ComunicacionesConfigService {
  private readonly logger = new Logger(ComunicacionesConfigService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly auditoria: AuditoriaService,
  ) {}

  async fila(condominioId: number): Promise<FilaComunicaciones | null> {
    const r = await this.ds.query(
      `SELECT * FROM condominio_comunicaciones WHERE condominio_id = $1`,
      [condominioId],
    );
    return r[0] ?? null;
  }

  private async filaOCrear(condominioId: number): Promise<FilaComunicaciones> {
    await this.ds.query(
      `INSERT INTO condominio_comunicaciones (condominio_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [condominioId],
    );
    return (await this.fila(condominioId)) as FilaComunicaciones;
  }

  secreto(f: FilaComunicaciones, campo: CampoSecreto): string | null {
    const valor = f[`${campo}_enc`];
    if (!valor) return null;
    try {
      return descifrar(valor, `${f.condominio_id}:${campo}`);
    } catch {
      this.logger.error(
        `No se pudo descifrar ${campo} del condominio ${f.condominio_id}: ¿cambió la clave de cifrado?`,
      );
      return null;
    }
  }

  private sellar(condominioId: number, campo: CampoSecreto, valor: string) {
    return cifrar(valor, `${condominioId}:${campo}`);
  }

  /** Lo que ve el administrador. Las contraseñas y tokens NUNCA salen del servidor. */
  async vista(condominioId: number) {
    const f = await this.filaOCrear(condominioId);
    const base = (process.env.API_PUBLIC_URL ?? '').replace(/\/+$/, '');
    return {
      correo: {
        email_activo: f.email_activo,
        smtp_host: f.smtp_host,
        smtp_puerto: f.smtp_puerto,
        smtp_seguridad: f.smtp_seguridad,
        smtp_usuario: f.smtp_usuario,
        tiene_smtp_password: !!f.smtp_password_enc,
        remitente_nombre: f.remitente_nombre,
        remitente_email: f.remitente_email,
        responder_a: f.responder_a,
        firma: f.firma,
        imap_activo: f.imap_activo,
        imap_host: f.imap_host,
        imap_puerto: f.imap_puerto,
        imap_seguridad: f.imap_seguridad,
        imap_usuario: f.imap_usuario,
        tiene_imap_password: !!f.imap_password_enc,
        imap_carpeta: f.imap_carpeta,
        imap_ultima_sync: f.imap_ultima_sync,
        imap_ultimo_error: f.imap_ultimo_error,
      },
      whatsapp: {
        wa_activo: f.wa_activo,
        wa_phone_number_id: f.wa_phone_number_id,
        wa_business_account_id: f.wa_business_account_id,
        wa_numero_visible: f.wa_numero_visible,
        tiene_wa_token: !!f.wa_token_enc,
        tiene_wa_app_secret: !!f.wa_app_secret_enc,
        // Este sí se muestra: hay que copiarlo en el panel de Meta
        wa_verify_token: this.secreto(f, 'wa_verify_token'),
        wa_plantilla: f.wa_plantilla,
        wa_plantilla_idioma: f.wa_plantilla_idioma,
        webhook_url: `${base}/acceso/webhook/whatsapp`,
      },
    };
  }

  async guardarCorreo(
    condominioId: number,
    usuarioId: number,
    dto: GuardarCorreoDto,
  ) {
    const antes = await this.filaOCrear(condominioId);
    const v = { ...antes, ...definidos(dto) } as FilaComunicaciones &
      GuardarCorreoDto;
    const cambios: Record<string, unknown> = {};
    for (const [k, valor] of Object.entries(definidos(dto))) {
      if (k.endsWith('_password')) continue;
      cambios[k] = valor === '' ? null : valor;
    }
    if (cambios.imap_carpeta === null) cambios.imap_carpeta = 'INBOX';

    for (const p of ['smtp', 'imap'] as const) {
      const nueva = dto[`${p}_password`];
      const guardada = antes[`${p}_password_enc`];
      const cambiaDestino = (
        ['host', 'puerto', 'usuario', 'seguridad'] as const
      )
        .map((c) => `${p}_${c}` as keyof FilaComunicaciones)
        .some((c) => (v[c] || null) !== (antes[c] || null));
      if (nueva) {
        cambios[`${p}_password_enc`] = this.sellar(
          condominioId,
          `${p}_password`,
          nueva,
        );
      } else if (!v[`${p}_usuario`]) {
        cambios[`${p}_password_enc`] = null;
      } else if (guardada && cambiaDestino) {
        // La clave guardada no se envía a un servidor o cuenta distintos de aquellos para los que se ingresó
        throw new BadRequestException(
          `Cambiaste el servidor, puerto, seguridad o usuario ${p.toUpperCase()}: vuelve a escribir su contraseña.`,
        );
      }
    }

    const final = { ...antes, ...cambios };
    if (final.email_activo && (!final.smtp_host || !final.remitente_email)) {
      throw new BadRequestException(
        'Para activar el envío indica el servidor SMTP y el correo remitente.',
      );
    }
    if (final.email_activo && final.smtp_usuario && !final.smtp_password_enc) {
      throw new BadRequestException('Falta la contraseña SMTP.');
    }
    if (
      final.imap_activo &&
      (!final.imap_host || !final.imap_usuario || !final.imap_password_enc)
    ) {
      throw new BadRequestException(
        'Para activar la recepción indica servidor, usuario y contraseña IMAP.',
      );
    }
    if (final.smtp_host) {
      await resolverDestino(
        final.smtp_host,
        final.smtp_puerto,
        PUERTOS_SMTP,
        final.smtp_seguridad,
      );
    }
    if (final.imap_host) {
      await resolverDestino(
        final.imap_host,
        final.imap_puerto,
        PUERTOS_IMAP,
        final.imap_seguridad,
      );
    }
    // Otro buzón: la lectura empieza de nuevo
    if (
      (['imap_host', 'imap_usuario', 'imap_carpeta'] as const).some(
        (c) => final[c] !== antes[c],
      )
    ) {
      Object.assign(cambios, {
        imap_uidvalidity: null,
        imap_ultimo_uid: 0,
        imap_ultima_sync: null,
        imap_ultimo_error: null,
      });
    }

    await this.escribir(condominioId, usuarioId, cambios, 'correo');
    return this.vista(condominioId);
  }

  async guardarWhatsApp(
    condominioId: number,
    usuarioId: number,
    dto: GuardarWhatsAppDto,
  ) {
    const antes = await this.filaOCrear(condominioId);
    const cambios: Record<string, unknown> = {};
    const secretos = ['wa_token', 'wa_app_secret', 'wa_verify_token'] as const;
    for (const [k, valor] of Object.entries(definidos(dto))) {
      if ((secretos as readonly string[]).includes(k)) continue;
      cambios[k] = valor === '' ? null : valor;
    }
    if (cambios.wa_plantilla_idioma === null)
      cambios.wa_plantilla_idioma = 'es';
    for (const campo of secretos) {
      const nuevo = dto[campo];
      if (nuevo) {
        cambios[`${campo}_enc`] = this.sellar(condominioId, campo, nuevo);
      }
    }
    if (!antes.wa_verify_token_enc && !dto.wa_verify_token) {
      cambios.wa_verify_token_enc = this.sellar(
        condominioId,
        'wa_verify_token',
        randomBytes(18).toString('base64url'),
      );
    }

    const final = { ...antes, ...cambios };
    if (
      final.wa_phone_number_id &&
      final.wa_phone_number_id === process.env.WHATSAPP_PHONE_NUMBER_ID
    ) {
      throw new ConflictException(
        'Ese número es el de la plataforma: no se puede asignar a un condominio.',
      );
    }
    if (final.wa_activo) {
      const token = this.secreto(final, 'wa_token');
      if (!final.wa_phone_number_id || !token) {
        throw new BadRequestException(
          'Para activar WhatsApp indica el ID del número de teléfono y el token de acceso.',
        );
      }
      if (!final.wa_app_secret_enc && !process.env.WHATSAPP_APP_SECRET) {
        throw new BadRequestException(
          'Falta la clave secreta de la app de Meta: sin ella no se pueden recibir mensajes.',
        );
      }
      // Comprueba con Meta que el token tiene acceso a ese número (evita registrar uno ajeno)
      const info = await this.consultarNumero(final.wa_phone_number_id, token);
      cambios.wa_numero_visible = info.numero;
    }

    try {
      await this.escribir(condominioId, usuarioId, cambios, 'whatsapp');
    } catch (e: any) {
      if (e?.code === '23505') {
        throw new ConflictException(
          'Ese número de WhatsApp ya está activo en otro condominio.',
        );
      }
      throw e;
    }
    return this.vista(condominioId);
  }

  async consultarNumero(
    phoneNumberId: string,
    token: string,
  ): Promise<{ numero: string | null; nombre: string | null }> {
    let resp: Response;
    let json: any;
    try {
      resp = await fetch(
        urlGraph(`${phoneNumberId}?fields=display_phone_number,verified_name`),
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      json = await resp.json().catch(() => ({}));
    } catch (e: any) {
      throw new BadRequestException(
        `No se pudo contactar a WhatsApp: ${e?.message ?? 'error de red'}`,
      );
    }
    if (!resp.ok || !json?.id) {
      throw new BadRequestException(
        `WhatsApp rechazó las credenciales: ${json?.error?.message ?? `HTTP ${resp.status}`}`,
      );
    }
    return {
      numero: json.display_phone_number ?? null,
      nombre: json.verified_name ?? null,
    };
  }

  private async escribir(
    condominioId: number,
    usuarioId: number,
    cambios: Record<string, unknown>,
    seccion: string,
  ) {
    // Las columnas provienen de los DTO (whitelist) y de este servicio, nunca del texto del cliente
    const columnas = Object.keys(cambios);
    await this.ds.transaction(async (m) => {
      const valores = columnas.map((c) => cambios[c]);
      const sets = columnas.map((c, i) => `${c} = $${i + 1}`);
      valores.push(usuarioId, condominioId);
      sets.push(`actualizado_por = $${valores.length - 1}`);
      sets.push(`actualizado_en = now()`);
      await m.query(
        `UPDATE condominio_comunicaciones SET ${sets.join(', ')} WHERE condominio_id = $${valores.length}`,
        valores,
      );
      // Auditoría: qué campos se tocaron, sin valores sensibles
      await this.auditoria.registrar(
        {
          accion: 'UPDATE',
          tabla: 'condominio_comunicaciones',
          condominioId,
          registroId: condominioId,
          usuarioId,
          detalle: {
            seccion,
            campos: columnas.map((c) => c.replace(/_enc$/, '')),
          },
        },
        m,
      );
    });
  }

  // ─────────────────────────── WhatsApp ───────────────────────────

  /** Número propio del condominio si está activo; si no, el de la plataforma. */
  async credencialesWhatsApp(
    condominioId?: number,
  ): Promise<CredencialesWhatsApp | null> {
    if (condominioId) {
      const f = await this.fila(condominioId);
      if (f?.wa_activo) {
        const token = this.secreto(f, 'wa_token');
        if (!token || !f.wa_phone_number_id) return null;
        return {
          condominioId,
          token,
          phoneNumberId: f.wa_phone_number_id,
          plantilla: f.wa_plantilla ?? undefined,
          idioma: f.wa_plantilla_idioma,
        };
      }
    }
    return credencialesDeEntorno();
  }

  /** ¿De qué condominio es el número que recibió el evento, y con qué secreto viene firmado? */
  async origenWebhook(
    phoneNumberId?: string,
  ): Promise<{ condominioId?: number; appSecret?: string }> {
    if (phoneNumberId) {
      const r = await this.ds.query(
        `SELECT * FROM condominio_comunicaciones WHERE wa_activo AND wa_phone_number_id = $1`,
        [phoneNumberId],
      );
      const f: FilaComunicaciones | undefined = r[0];
      if (f) {
        return {
          condominioId: f.condominio_id,
          appSecret: f.wa_app_secret_enc
            ? (this.secreto(f, 'wa_app_secret') ?? undefined)
            : process.env.WHATSAPP_APP_SECRET,
        };
      }
    }
    return { appSecret: process.env.WHATSAPP_APP_SECRET };
  }

  /** Verificación del webhook (GET de Meta): vale el token de la plataforma o el de un condominio. */
  async verifyTokenValido(token: string): Promise<boolean> {
    if (token === process.env.WHATSAPP_VERIFY_TOKEN) return true;
    const filas: FilaComunicaciones[] = await this.ds.query(
      `SELECT * FROM condominio_comunicaciones WHERE wa_verify_token_enc IS NOT NULL`,
    );
    return filas.some((f) => this.secreto(f, 'wa_verify_token') === token);
  }
}

export function credencialesDeEntorno(): CredencialesWhatsApp | null {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return null;
  return {
    condominioId: null,
    token,
    phoneNumberId,
    plantilla: process.env.WHATSAPP_TEMPLATE_SOLICITUD,
    idioma: process.env.WHATSAPP_TEMPLATE_LANG || 'es',
  };
}

/** Quita lo no enviado (undefined o null): significa "no cambiar". */
function definidos<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>;
}
