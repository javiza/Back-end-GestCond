import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ImapFlow } from 'imapflow';
import { ParsedMail, simpleParser } from 'mailparser';
import { DataSource } from 'typeorm';
import { ESTADOS_CONDOMINIO_BLOQUEADOS } from '../../common/tenant/membresia';
import {
  ComunicacionesConfigService,
  FilaComunicaciones,
} from './comunicaciones-config.service';
import { PUERTOS_IMAP, resolverDestino } from './red-segura';

/** Máximo por revisión (los siguientes llegan en la próxima) y la primera vez. */
const POR_REVISION = 50;
const PRIMERA_VEZ = 30;
const BYTES_POR_CORREO = 512 * 1024;
/** Tiempo total por operación: un servidor que responde a cuentagotas no puede retenerla. */
const PLAZO_PRUEBA_MS = 30_000;
const PLAZO_REVISION_MS = 120_000;
const REVISIONES_SIMULTANEAS = 4;

/** Lee por IMAP los correos que llegan a la casilla del condominio y los deja en la bandeja. */
@Injectable()
export class CorreoEntranteService {
  private readonly logger = new Logger(CorreoEntranteService.name);
  private readonly enCurso = new Set<number>();
  private revisandoTodos = false;

  constructor(
    private readonly ds: DataSource,
    private readonly config: ComunicacionesConfigService,
  ) {}

  private async conectar(f: FilaComunicaciones): Promise<ImapFlow> {
    const password = this.config.secreto(f, 'imap_password');
    if (!f.imap_host || !f.imap_usuario || !password) {
      throw new BadRequestException(
        'Completa y guarda servidor, usuario y contraseña IMAP.',
      );
    }
    const destino = await resolverDestino(
      f.imap_host,
      f.imap_puerto,
      PUERTOS_IMAP,
      f.imap_seguridad,
    );
    const cliente = new ImapFlow({
      host: destino.host,
      port: f.imap_puerto,
      secure: f.imap_seguridad === 'SSL',
      doSTARTTLS:
        f.imap_seguridad === 'SSL'
          ? undefined
          : f.imap_seguridad === 'STARTTLS',
      servername: destino.servername,
      auth: { user: f.imap_usuario, pass: password },
      logger: false,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      // El servidor lo elige cada condominio: se limita la memoria que puede hacer usar
      maxLiteralSize: 2 * BYTES_POR_CORREO,
      maxResponseSize: 8 * BYTES_POR_CORREO,
      maxLineLength: 4 * BYTES_POR_CORREO,
    });
    // Sin este oyente, un corte de conexión detendría el proceso
    cliente.on('error', (e: Error) => this.logger.warn(`IMAP: ${e.message}`));
    try {
      await cliente.connect();
    } catch (e: any) {
      cliente.close();
      throw new BadRequestException(`No se pudo conectar: ${motivo(e)}`);
    }
    return cliente;
  }

  /** Corta la conexión si la operación completa supera el plazo. */
  private async conPlazo<T>(
    cliente: ImapFlow,
    ms: number,
    operacion: () => Promise<T>,
  ): Promise<T> {
    let reloj: NodeJS.Timeout | undefined;
    const limite = new Promise<never>((_, rechazar) => {
      reloj = setTimeout(() => {
        cliente.close();
        rechazar(new Error('el servidor tardó demasiado en responder'));
      }, ms);
    });
    try {
      return await Promise.race([operacion(), limite]);
    } finally {
      clearTimeout(reloj);
    }
  }

  async probar(condominioId: number) {
    const f = await this.config.fila(condominioId);
    if (!f) throw new BadRequestException('Guarda primero la configuración.');
    const cliente = await this.conectar(f);
    try {
      const estado = await this.conPlazo(cliente, PLAZO_PRUEBA_MS, () =>
        cliente.status(f.imap_carpeta, { messages: true }),
      );
      if (!estado) throw new Error('la carpeta no existe');
      return {
        ok: true,
        mensaje: `Conexión correcta. La carpeta "${f.imap_carpeta}" tiene ${estado.messages ?? 0} correos.`,
      };
    } catch (e: any) {
      throw new BadRequestException(
        `Conectó, pero no se pudo abrir la carpeta "${f.imap_carpeta}": ${motivo(e)}`,
      );
    } finally {
      await this.cerrar(cliente);
    }
  }

  private async cerrar(cliente: ImapFlow) {
    await this.conPlazo(cliente, 5_000, () => cliente.logout()).catch(() =>
      cliente.close(),
    );
  }

  async sincronizar(condominioId: number): Promise<{ nuevos: number }> {
    const f = await this.config.fila(condominioId);
    if (!f?.imap_activo) {
      throw new BadRequestException(
        'La recepción de correo (IMAP) no está activada.',
      );
    }
    if (this.enCurso.has(condominioId)) return { nuevos: 0 };
    this.enCurso.add(condominioId);
    try {
      const nuevos = await this.leer(f);
      await this.ds.query(
        `UPDATE condominio_comunicaciones SET imap_ultima_sync = now(), imap_ultimo_error = NULL
          WHERE condominio_id = $1`,
        [condominioId],
      );
      return { nuevos };
    } catch (e: any) {
      const error = String(e?.message ?? e).slice(0, 500);
      await this.ds.query(
        `UPDATE condominio_comunicaciones SET imap_ultimo_error = $2 WHERE condominio_id = $1`,
        [condominioId, error],
      );
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException(
        `No se pudo revisar el correo: ${motivo(e)}`,
      );
    } finally {
      this.enCurso.delete(condominioId);
    }
  }

  private async leer(f: FilaComunicaciones): Promise<number> {
    const cliente = await this.conectar(f);
    try {
      return await this.conPlazo(cliente, PLAZO_REVISION_MS, () =>
        this.leerBuzon(cliente, f),
      );
    } finally {
      await this.cerrar(cliente);
    }
  }

  private async leerBuzon(
    cliente: ImapFlow,
    f: FilaComunicaciones,
  ): Promise<number> {
    const candado = await cliente.getMailboxLock(f.imap_carpeta, {
      readOnly: true, // no marca nada como leído en el buzón
    });
    try {
      const buzon = cliente.mailbox;
      if (!buzon || !buzon.exists) return 0;
      const validez = String(buzon.uidValidity);
      const continua = f.imap_uidvalidity === validez;
      const desde = continua ? Number(f.imap_ultimo_uid) : 0;

      let uids: number[];
      if (continua && desde > 0) {
        const hallados = await cliente.search(
          { uid: `${desde + 1}:*` },
          { uid: true },
        );
        // "n:*" siempre incluye el último, aunque sea anterior a n
        uids = (hallados || [])
          .filter((u) => u > desde)
          .sort((a, b) => a - b)
          .slice(0, POR_REVISION);
      } else {
        const hallados = await cliente.search({ all: true }, { uid: true });
        uids = (hallados || []).sort((a, b) => a - b).slice(-PRIMERA_VEZ);
      }
      if (!uids.length) return 0;

      let nuevos = 0;
      for (const uid of uids) {
        const m = await cliente.fetchOne(
          String(uid),
          {
            uid: true,
            internalDate: true,
            source: { start: 0, maxLength: BYTES_POR_CORREO },
          },
          { uid: true },
        );
        if (m && m.source) {
          nuevos += await this.guardar(
            f.condominio_id,
            `${validez}:${uid}`,
            m.source,
            m.internalDate ? new Date(m.internalDate) : new Date(),
          );
        }
        await this.ds.query(
          `UPDATE condominio_comunicaciones SET imap_uidvalidity = $2, imap_ultimo_uid = $3
              WHERE condominio_id = $1`,
          [f.condominio_id, validez, uid],
        );
      }
      return nuevos;
    } finally {
      candado.release();
    }
  }

  private async guardar(
    condominioId: number,
    uidUnico: string,
    fuente: Buffer,
    fecha: Date,
  ): Promise<number> {
    let p: ParsedMail;
    try {
      p = await simpleParser(fuente, {
        skipImageLinks: true,
        skipTextToHtml: true,
      });
    } catch (e) {
      // Un correo malformado no puede detener la lectura de los siguientes
      this.logger.warn(
        `Condominio ${condominioId}: correo ${uidUnico} ilegible: ${(e as Error).message}`,
      );
      return 0;
    }
    const remitente = p.replyTo?.value?.[0] ?? p.from?.value?.[0];
    const direccion = remitente?.address;
    if (!direccion) return 0;
    const nombre = p.from?.value?.[0]?.name || remitente?.name || null;
    let cuerpo = (p.text ?? '').trim().slice(0, 20_000);
    if (p.attachments?.length) {
      cuerpo += `\n\n[${p.attachments.length} adjunto(s): revísalos en tu programa de correo]`;
    }
    const messageId = p.messageId?.slice(0, 500) ?? null;
    const filas = await this.ds.query(
      `INSERT INTO comunicacion_mensajes
         (condominio_id, canal, direccion, contraparte, contraparte_nombre, asunto, cuerpo,
          proveedor_id, message_id, estado, fecha)
       VALUES ($1,'EMAIL','ENTRANTE',$2,$3,$4,$5,$6,$7,'RECIBIDO',$8)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        condominioId,
        limpio(direccion).slice(0, 255),
        nombre ? limpio(nombre).slice(0, 255) : null,
        limpio(p.subject ?? '(sin asunto)').slice(0, 500),
        limpio(cuerpo),
        limpio(messageId ?? uidUnico).slice(0, 500),
        messageId ? limpio(messageId) : null,
        fecha,
      ],
    );
    return filas.length;
  }

  /** Revisión automática cada 5 minutos de las casillas activas. */
  @Interval(5 * 60_000)
  async revisarTodos(): Promise<void> {
    if (this.revisandoTodos) return;
    this.revisandoTodos = true;
    try {
      const activos: { condominio_id: number }[] = await this.ds.query(
        `SELECT cc.condominio_id FROM condominio_comunicaciones cc
           JOIN condominios c ON c.id = cc.condominio_id
          WHERE cc.imap_activo AND c.estado <> ALL($1::text[])`,
        [ESTADOS_CONDOMINIO_BLOQUEADOS],
      );
      const cola = [...activos];
      const trabajar = async () => {
        for (let a = cola.shift(); a; a = cola.shift()) {
          const id = a.condominio_id;
          await this.sincronizar(id).catch((e) =>
            this.logger.warn(`Condominio ${id}: ${(e as Error).message}`),
          );
        }
      };
      await Promise.all(
        Array.from({ length: REVISIONES_SIMULTANEAS }, trabajar),
      );
    } catch (e) {
      this.logger.warn(`Revisión de correo: ${(e as Error).message}`);
    } finally {
      this.revisandoTodos = false;
    }
  }
}

/** PostgreSQL no admite el carácter nulo en textos. */
const limpio = (t: string) => t.replaceAll('\u0000', '');

function motivo(e: any): string {
  if (e?.authenticationFailed) return 'usuario o contraseña incorrectos.';
  return String(e?.responseText ?? e?.message ?? 'error desconocido').slice(
    0,
    300,
  );
}
