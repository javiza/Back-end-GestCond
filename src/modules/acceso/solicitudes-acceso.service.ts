import { traducirPara } from '../../common/terminologia/unidad';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { AccesoConfigService } from './acceso-config.service';
import { CasaContactosService } from './casa-contactos.service';
import { WhatsAppService } from './whatsapp.service';
import { RegistrosIngresosService } from '../registros-ingreso/registros-ingreso.service';
import { AutorizacionQRService } from '../autorizacion_qr/autorizacion_qr.service';
import { SolicitudAcceso } from './entities/acceso.entities';
import {
  ACTOR_SISTEMA,
  Actor,
  ConfigAcceso,
  ESTADOS_ABIERTOS,
  ESTADOS_HABILITAN_INGRESO,
  Paso,
  TipoEvento,
  construirPlan,
  enmascararTelefono,
  esPasoLlamada,
  esPasoWhatsApp,
  rolDelPaso,
  segundosRestantes,
} from './acceso.types';
import {
  AutorizacionVerbalDto,
  CrearSolicitudDto,
  DecisionAdminDto,
  RegistrarLlamadaDto,
} from './dto/acceso.dto';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const filas = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : r);

@Injectable()
export class SolicitudesAccesoService {
  private readonly logger = new Logger(SolicitudesAccesoService.name);
  private procesando = false;

  constructor(
    private readonly ds: DataSource,
    private readonly config: AccesoConfigService,
    private readonly contactos: CasaContactosService,
    private readonly wa: WhatsAppService,
    private readonly registros: RegistrosIngresosService,
    private readonly qr: AutorizacionQRService,
  ) {}

  // ───────────────────────── bitácora ─────────────────────────
  async evento(
    s: Pick<SolicitudAcceso, 'id' | 'condominio_id'>,
    tipo: TipoEvento,
    actor: Actor,
    extra: { motivo?: string | null; detalle?: Record<string, unknown> } = {},
  ) {
    await this.ds.query(
      `INSERT INTO solicitud_acceso_eventos
         (condominio_id, id_solicitud, tipo, actor_tipo, actor_usuario_id, actor_nombre, motivo, detalle)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        s.condominio_id,
        s.id,
        tipo,
        actor.tipo,
        actor.usuarioId ?? null,
        actor.nombre ?? null,
        extra.motivo ?? null,
        extra.detalle ? JSON.stringify(extra.detalle) : null,
      ],
    );
  }

  private actorDe(u: UsuarioAutenticado): Actor {
    return {
      tipo: u.rol === RolUsuario.ADMINISTRADOR ? 'ADMINISTRADOR' : 'GUARDIA',
      usuarioId: u.id,
      nombre: u.nombre,
    };
  }

  private async cargar(cid: number, id: number): Promise<SolicitudAcceso> {
    const s = await this.ds
      .getRepository(SolicitudAcceso)
      .findOne({ where: { id, condominio_id: cid } });
    if (!s) throw new NotFoundException('Solicitud no encontrada.');
    return s;
  }

  private async guardiaDe(cid: number, user: UsuarioAutenticado) {
    if (!user.id_guardia)
      throw new BadRequestException(
        'El usuario autenticado no está asociado a un guardia.',
      );
    const g = await this.ds.query(
      `SELECT id, nombre, puede_autorizar_excepciones FROM guardias
        WHERE id = $1 AND condominio_id = $2 AND activo`,
      [user.id_guardia, cid],
    );
    if (!g.length) throw new ForbiddenException('Guardia no vigente.');
    return g[0] as {
      id: number;
      nombre: string;
      puede_autorizar_excepciones: boolean;
    };
  }

  // ───────────────────────── creación ─────────────────────────
  async crear(cid: number, user: UsuarioAutenticado, dto: CrearSolicitudDto) {
    const guardia = await this.guardiaDe(cid, user);
    const casa = await this.ds.query(
      `SELECT id, direccion FROM casas WHERE id = $1 AND condominio_id = $2`,
      [dto.id_casa, cid],
    );
    if (!casa.length)
      throw new NotFoundException('La vivienda no existe en tu condominio.');

    const cfgFila = await this.config.obtener(cid);
    const cfg = AccesoConfigService.aConfig(cfgFila);
    const { principal, segundo } = await this.contactos.resolver(
      cid,
      dto.id_casa,
    );
    const plan = construirPlan(cfg, {
      principal: !!principal,
      segundo: !!segundo,
    });

    if (dto.es_emergencia) {
      if (!cfg.emergencia_habilitada)
        throw new ForbiddenException(
          'Este condominio no tiene habilitado el protocolo de emergencia.',
        );
      if (!dto.motivo_emergencia)
        throw new BadRequestException(
          'Debes indicar el motivo de la emergencia.',
        );
    }

    const lugar = String(casa[0].direccion).slice(0, 100);
    const ins = await this.ds.query(
      `INSERT INTO solicitudes_acceso
        (condominio_id, id_casa, lugar_destino, tipo_visita, nombre_visita, rut, patente, tipo_vehiculo,
         es_emergencia, motivo_emergencia, estado, plan, paso_actual, paso_iniciado_en, config_snapshot,
         id_guardia, guardia_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDIENTE',$11::jsonb,0,now(),$12::jsonb,$13,$14)
       RETURNING id`,
      [
        cid,
        dto.id_casa,
        lugar,
        dto.tipo_visita,
        dto.nombre_visita?.trim() || null,
        dto.rut?.toUpperCase() || null,
        dto.patente?.trim() || null,
        dto.tipo_vehiculo?.trim() || null,
        !!dto.es_emergencia,
        dto.motivo_emergencia ?? null,
        JSON.stringify(plan),
        JSON.stringify({ version: cfgFila.version, config: cfg }),
        guardia.id,
        guardia.nombre,
      ],
    );
    const id: number = ins[0].id;
    const actor = this.actorDe(user);
    await this.evento({ id, condominio_id: cid }, 'VISITA_REGISTRADA', actor, {
      detalle: {
        id_casa: dto.id_casa,
        tipo_visita: dto.tipo_visita,
        plan: plan.map((p) => p.tipo),
        sin_medios_de_contacto: plan.length === 0,
      },
    });

    // 1) Autorización anticipada (QR)
    if (dto.codigo_qr) {
      await this.autorizacionAnticipada(cid, user, id, dto, actor);
      return this.vistaGuardia(cid, user, id);
    }

    // 2) Emergencia
    if (dto.es_emergencia) {
      await this.evento(
        { id, condominio_id: cid },
        'EMERGENCIA_DECLARADA',
        actor,
        {
          motivo: dto.motivo_emergencia,
        },
      );
      await this.ds.query(
        `UPDATE solicitudes_acceso SET alerta_admin = TRUE WHERE id = $1 AND condominio_id = $2`,
        [id, cid],
      );
      await this.evento(
        { id, condominio_id: cid },
        'ALERTA_ADMIN',
        ACTOR_SISTEMA,
        {
          motivo: 'Emergencia declarada',
        },
      );
      if (cfg.emergencia_ingreso_inmediato) {
        await this.resolverFinal(
          { id, condominio_id: cid },
          ['PENDIENTE'],
          'EXCEPCION',
          {
            via: 'EMERGENCIA',
            texto: `Emergencia declarada por ${guardia.nombre}`,
            actor,
            motivo: dto.motivo_emergencia!,
          },
        );
        await this.notificar({ id, condominio_id: cid }, 'PRINCIPAL', true);
        return this.vistaGuardia(cid, user, id);
      }
    }

    // 3) Flujo normal: solicitar autorización
    await this.entrarPaso(await this.cargar(cid, id));
    return this.vistaGuardia(cid, user, id);
  }

  /**
   * El responsable autorizó de palabra o por teléfono y el sistema exige autorización previa.
   * Se crea una solicitud ya AUTORIZADA (vía VERBAL/TELEFONICA) con el nombre de quien autorizó,
   * se deja en la bitácora y se alerta al administrador; luego se registra el ingreso real.
   */
  async autorizacionVerbal(
    cid: number,
    user: UsuarioAutenticado,
    dto: AutorizacionVerbalDto,
  ) {
    const guardia = await this.guardiaDe(cid, user);
    // Reintento de un ingreso ya guardado: no se crea otra solicitud ni otro registro
    const repetido = await this.registros.porClaveEnvio(dto.clave_envio, cid);
    if (repetido) {
      const [previa] = await this.ds.query(
        `SELECT id FROM solicitudes_acceso WHERE id_registro_ingreso = $1 AND condominio_id = $2`,
        [repetido.id, cid],
      );
      if (previa) return this.vistaGuardia(cid, user, previa.id);
      throw new ConflictException('El ingreso ya fue registrado.');
    }
    if (dto.id_casa) {
      const casa = await this.ds.query(
        `SELECT id FROM casas WHERE id = $1 AND condominio_id = $2`,
        [dto.id_casa, cid],
      );
      if (!casa.length)
        throw new NotFoundException('La vivienda no existe en tu condominio.');
    }
    const cfgFila = await this.config.obtener(cid);
    const cfg = AccesoConfigService.aConfig(cfgFila);
    const canal = dto.canal ?? 'RESPONSABLE';
    const canalTxt =
      canal === 'TELEFONICA'
        ? 'telefónica'
        : canal === 'VERBAL'
          ? 'verbal'
          : 'del responsable';
    const autorizadoPor = (
      canal === 'RESPONSABLE'
        ? `Responsable: ${dto.autorizado_por.trim()} (autorizado)`
        : `Responsable: ${dto.autorizado_por.trim()} (${canalTxt})`
    ).slice(0, 100);
    const motivo =
      dto.observacion?.trim() ||
      `Autorización ${canalTxt} de la vivienda (declarada por el guardia)`;
    const actor = this.actorDe(user);

    const ins = await this.ds.query(
      `INSERT INTO solicitudes_acceso
        (condominio_id, id_casa, lugar_destino, tipo_visita, nombre_visita, rut, patente, tipo_vehiculo,
         estado, plan, paso_actual, paso_iniciado_en, config_snapshot, alerta_admin,
         via_autorizacion, autorizado_por_texto, decidido_por_usuario_id, decidido_por_rol,
         decision_motivo, decidido_en, id_guardia, guardia_nombre)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'AUTORIZADA','[]'::jsonb,0,now(),$9::jsonb,TRUE,
               $10,$11,$12,$13,$14,now(),$15,$16)
       RETURNING id`,
      [
        cid,
        dto.id_casa ?? null,
        dto.lugar_destino.trim().slice(0, 100),
        dto.tipo_visita,
        dto.nombre_visita?.trim() || null,
        dto.rut?.toUpperCase() || null,
        dto.patente?.trim() || null,
        dto.tipo_vehiculo?.trim() || null,
        JSON.stringify({ version: cfgFila.version, config: cfg }),
        canal,
        autorizadoPor,
        user.id,
        actor.tipo,
        motivo,
        guardia.id,
        guardia.nombre,
      ],
    );
    const id: number = ins[0].id;
    const ref = { id, condominio_id: cid };
    await this.evento(ref, 'VISITA_REGISTRADA', actor, {
      detalle: {
        tipo_visita: dto.tipo_visita,
        id_casa: dto.id_casa ?? null,
        via: canal,
      },
    });
    await this.evento(ref, 'AUTORIZACION_RECIBIDA', actor, {
      motivo,
      detalle: {
        via: canal,
        autorizado_por: dto.autorizado_por.trim(),
        declarado_por_guardia: true,
      },
    });
    await this.evento(ref, 'ALERTA_ADMIN', ACTOR_SISTEMA, {
      motivo: `Autorización ${canalTxt} declarada por el guardia ${guardia.nombre}`,
    });
    // Los acompañantes se guardan junto con el ingreso principal: entran todos o ninguno
    return this.confirmarIngreso(cid, user, id, {
      clave_envio: dto.clave_envio,
      acompanantes: dto.acompanantes,
    });
  }

  private async autorizacionAnticipada(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    dto: CrearSolicitudDto,
    actor: Actor,
  ) {
    const q = await this.ds.query(
      `SELECT q.id, q.usado, q.nombre_visita, u.nombre AS dueno, u.rol::text AS rol,
              (SELECT r.id_casa FROM residentes r
                WHERE r.id_usuario = q.id_usuario AND r.condominio_id = q.condominio_id AND r.activo
                LIMIT 1) AS casa
         FROM autorizacion_qr q LEFT JOIN usuarios u ON u.id = q.id_usuario
        WHERE q.codigo_qr = $1 AND q.condominio_id = $2`,
      [dto.codigo_qr, cid],
    );
    const fila = q[0];
    const abortar = async (msg: string, Exc: any = BadRequestException) => {
      await this.ds.query(
        `UPDATE solicitudes_acceso SET estado = 'CANCELADA', decision_motivo = $3, decidido_en = now()
          WHERE id = $1 AND condominio_id = $2`,
        [id, cid, msg],
      );
      await this.evento(
        { id, condominio_id: cid },
        'SOLICITUD_CANCELADA',
        ACTOR_SISTEMA,
        {
          motivo: msg,
        },
      );
      throw new Exc(msg);
    };
    if (!fila)
      return abortar('Código QR inválido o inexistente.', NotFoundException);
    if (fila.usado)
      return abortar('El código QR ya fue utilizado.', ConflictException);
    if (fila.casa !== dto.id_casa && fila.rol !== 'administrador')
      return abortar('El código QR no corresponde a esa vivienda.');

    await this.qr.validarQR(
      {
        codigo_qr: dto.codigo_qr!,
        tipo_visita: dto.tipo_visita,
        nombre: dto.nombre_visita,
        rut: dto.rut,
        patente: dto.patente,
      },
      { id: user.id, rol: user.rol, id_guardia: user.id_guardia },
      cid,
    );
    await this.ds.query(
      `UPDATE solicitudes_acceso SET id_autorizacion_qr = $3 WHERE id = $1 AND condominio_id = $2`,
      [id, cid, fila.id],
    );
    await this.evento(
      { id, condominio_id: cid },
      'AUTORIZACION_ANTICIPADA',
      actor,
      {
        detalle: { id_autorizacion_qr: fila.id, autorizado_por: fila.dueno },
      },
    );
    await this.resolverFinal(
      { id, condominio_id: cid },
      ['PENDIENTE'],
      'AUTORIZADA',
      {
        via: 'ANTICIPADA_QR',
        texto: fila.dueno ?? 'Autorización anticipada (QR)',
        actor: { tipo: 'RESPONSABLE', nombre: fila.dueno ?? null },
        motivo: 'Autorización anticipada mediante QR',
      },
    );
    await this.notificar({ id, condominio_id: cid }, 'PRINCIPAL', true);
  }

  // ───────────────────────── motor de pasos ─────────────────────────
  /** Aplica el paso en el que la solicitud YA está (la fila ya apunta a ese paso). */
  private async entrarPaso(s: SolicitudAcceso): Promise<void> {
    if (s.estado !== 'PENDIENTE') return;
    const paso: Paso | undefined = s.plan[s.paso_actual];
    if (!paso) return this.aplicarSinRespuesta(s);
    if (esPasoLlamada(paso)) return; // el guardia llama y registra el resultado
    const ok = await this.notificar(s, rolDelPaso(paso), false);
    if (!ok) return this.siguiente(s, 'Notificación fallida');
  }

  /** Avanza un paso con claim atómico: si otro proceso ya lo hizo, no hace nada. */
  private async siguiente(s: SolicitudAcceso, razon: string): Promise<void> {
    const r = filas(
      await this.ds.query(
        `UPDATE solicitudes_acceso
            SET paso_actual = paso_actual + 1, paso_iniciado_en = now(), actualizado_en = now()
          WHERE id = $1 AND condominio_id = $2 AND estado = 'PENDIENTE' AND paso_actual = $3
          RETURNING *`,
        [s.id, s.condominio_id, s.paso_actual],
      ),
    );
    if (!r.length) return;
    await this.evento(s, 'TIEMPO_ESPERA_AGOTADO', ACTOR_SISTEMA, {
      motivo: razon,
      detalle: { paso: s.plan[s.paso_actual]?.tipo ?? null },
    });
    await this.entrarPaso(r[0] as SolicitudAcceso);
  }

  private async aplicarSinRespuesta(s: SolicitudAcceso) {
    const accion =
      (s.config_snapshot?.config as ConfigAcceso)?.accion_sin_respuesta ??
      'DENEGAR';
    if (accion === 'DENEGAR') {
      const ok = await this.resolverFinal(s, ['PENDIENTE'], 'DENEGADA', {
        via: 'CONTINGENCIA',
        texto: null,
        actor: ACTOR_SISTEMA,
        motivo: 'Sin respuesta de los responsables: contingencia DENEGAR',
      });
      if (ok)
        await this.evento(s, 'CONTINGENCIA_APLICADA', ACTOR_SISTEMA, {
          detalle: { accion, sin_pasos: s.plan.length === 0 },
        });
      return;
    }
    const r = filas(
      await this.ds.query(
        `UPDATE solicitudes_acceso SET estado = 'SIN_RESPUESTA', alerta_admin = TRUE, actualizado_en = now()
          WHERE id = $1 AND condominio_id = $2 AND estado = 'PENDIENTE' RETURNING id`,
        [s.id, s.condominio_id],
      ),
    );
    if (!r.length) return;
    await this.evento(s, 'CONTINGENCIA_APLICADA', ACTOR_SISTEMA, {
      detalle: { accion, sin_pasos: s.plan.length === 0 },
    });
    await this.evento(s, 'ALERTA_ADMIN', ACTOR_SISTEMA, {
      motivo: 'Sin respuesta de los responsables',
    });
  }

  /** Cambio de estado atómico (solo si sigue en uno de los estados esperados). Devuelve true si aplicó. */
  private async resolverFinal(
    s: Pick<SolicitudAcceso, 'id' | 'condominio_id'>,
    desde: string[],
    a: 'AUTORIZADA' | 'EXCEPCION' | 'RECHAZADA' | 'DENEGADA' | 'CANCELADA',
    d: { via: string; texto: string | null; actor: Actor; motivo: string },
  ): Promise<boolean> {
    const r = filas(
      await this.ds.query(
        `UPDATE solicitudes_acceso
            SET estado = $4, via_autorizacion = $5, autorizado_por_texto = $6,
                decidido_por_usuario_id = $7, decidido_por_rol = $8, decision_motivo = $9,
                decidido_en = now(), actualizado_en = now()
          WHERE id = $1 AND condominio_id = $2 AND estado = ANY($3::text[])
          RETURNING id`,
        [
          s.id,
          s.condominio_id,
          desde,
          a,
          d.via,
          d.texto?.slice(0, 100) ?? null,
          d.actor.usuarioId ?? null,
          d.actor.tipo,
          d.motivo,
        ],
      ),
    );
    if (!r.length) return false;
    const detalle = { via: d.via, estado: a };
    if (a === 'AUTORIZADA')
      await this.evento(
        s,
        d.actor.tipo === 'ADMINISTRADOR'
          ? 'DECISION_ADMIN'
          : 'AUTORIZACION_RECIBIDA',
        d.actor,
        { motivo: d.motivo, detalle },
      );
    else if (a === 'RECHAZADA')
      await this.evento(s, 'RECHAZO_RECIBIDO', d.actor, {
        motivo: d.motivo,
        detalle,
      });
    else if (a === 'DENEGADA' && d.actor.tipo === 'ADMINISTRADOR')
      await this.evento(s, 'DECISION_ADMIN', d.actor, {
        motivo: d.motivo,
        detalle,
      });
    else if (a === 'CANCELADA')
      await this.evento(s, 'SOLICITUD_CANCELADA', d.actor, {
        motivo: d.motivo,
        detalle,
      });
    if (a === 'RECHAZADA' || a === 'DENEGADA')
      await this.evento(s, 'INGRESO_RECHAZADO', d.actor, {
        motivo: d.motivo,
        detalle,
      });
    return true;
  }

  /** Cron + carga perezosa: aplica los vencimientos aunque falle el cron. */
  @Interval(10_000)
  async tick() {
    if (this.procesando) return;
    this.procesando = true;
    try {
      await this.procesarVencidas();
    } catch (e: any) {
      this.logger.error(`Error procesando vencimientos: ${e?.message}`);
    } finally {
      this.procesando = false;
    }
  }

  async procesarVencidas(cid?: number) {
    const ids: { id: number; condominio_id: number }[] = await this.ds.query(
      `SELECT id, condominio_id FROM solicitudes_acceso
        WHERE estado = 'PENDIENTE' AND ($1::int IS NULL OR condominio_id = $1)
          AND (paso_actual >= jsonb_array_length(plan)
               OR paso_iniciado_en + ((plan -> paso_actual ->> 'espera_seg')::int * interval '1 second') <= now())`,
      [cid ?? null],
    );
    for (const x of ids) {
      const s = await this.cargar(x.condominio_id, x.id).catch(() => null);
      if (!s || s.estado !== 'PENDIENTE') continue;
      if (s.paso_actual >= s.plan.length) await this.aplicarSinRespuesta(s);
      else await this.siguiente(s, 'Tiempo de espera agotado');
    }
  }

  // ───────────────────────── notificaciones ─────────────────────────
  private async notificar(
    s: Pick<SolicitudAcceso, 'id' | 'condominio_id'>,
    rol: 'PRINCIPAL' | 'SEGUNDO',
    informativa: boolean,
  ): Promise<boolean> {
    const sol = await this.cargar(s.condominio_id, s.id);
    const { principal, segundo } = sol.id_casa
      ? await this.contactos.resolver(sol.condominio_id, sol.id_casa)
      : { principal: null, segundo: null };
    const c = rol === 'PRINCIPAL' ? principal : segundo;
    if (!c) {
      await this.evento(sol, 'NOTIFICACION_FALLIDA', ACTOR_SISTEMA, {
        detalle: { destinatario: rol, error: 'Sin teléfono utilizable' },
      });
      return false;
    }
    const token = randomBytes(16).toString('hex');
    const ins = await this.ds.query(
      `INSERT INTO solicitud_acceso_notificaciones
         (condominio_id, id_solicitud, destinatario, nombre_destinatario, telefono, token_hash, informativa)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [
        sol.condominio_id,
        sol.id,
        rol,
        c.nombre,
        c.telefono,
        hash(token),
        informativa,
      ],
    );
    const nid: number = ins[0].id;
    await this.evento(sol, 'NOTIFICACION_GENERADA', ACTOR_SISTEMA, {
      detalle: { destinatario: rol, canal: 'WHATSAPP', informativa },
    });
    if (rol === 'SEGUNDO' && !informativa)
      await this.evento(sol, 'SEGUNDO_RESPONSABLE_CONTACTADO', ACTOR_SISTEMA, {
        detalle: {
          canal: 'WHATSAPP',
          telefono: enmascararTelefono(c.telefono),
        },
      });

    const quien = sol.nombre_visita || 'Una visita';
    const protocolo = informativa
      ? await traducirPara(
          this.ds,
          sol.condominio_id,
          'protocolo del condominio',
        )
      : '';
    const tipoVisita = await traducirPara(
      this.ds,
      sol.condominio_id,
      sol.tipo_visita,
    );
    const texto = informativa
      ? `REGISTERIA: ${quien} (${tipoVisita}) ingresa a ${sol.lugar_destino}. Autorizado por: ${sol.autorizado_por_texto ?? protocolo}.`
      : `REGISTERIA: ${quien} (${tipoVisita}) solicita ingresar a ${sol.lugar_destino}. ¿Autoriza el ingreso?`;
    const res = await this.wa.enviar({
      condominioId: sol.condominio_id,
      telefono: c.telefono,
      texto,
      botones: informativa
        ? undefined
        : {
            autorizarId: `SENTRI|${token}|SI`,
            rechazarId: `SENTRI|${token}|NO`,
          },
    });
    if (res.ok) {
      await this.ds.query(
        `UPDATE solicitud_acceso_notificaciones SET estado = 'ENVIADA', proveedor_msg_id = $2, actualizado_en = now() WHERE id = $1`,
        [nid, res.messageId],
      );
      await this.evento(sol, 'NOTIFICACION_ENVIADA', ACTOR_SISTEMA, {
        detalle: { destinatario: rol, informativa, mensaje: res.messageId },
      });
      return true;
    }
    await this.ds.query(
      `UPDATE solicitud_acceso_notificaciones SET estado = 'FALLIDA', error = $2, actualizado_en = now() WHERE id = $1`,
      [nid, res.error?.slice(0, 500) ?? null],
    );
    await this.evento(sol, 'NOTIFICACION_FALLIDA', ACTOR_SISTEMA, {
      detalle: { destinatario: rol, informativa, error: res.error },
    });
    return false;
  }

  // ─────────── respuestas del proveedor (webhook de WhatsApp) ───────────
  /** `condominioId`: si el evento llegó al número propio de un condominio, solo afecta a ese. */
  async estadoDeMensaje(
    msgId: string,
    status: string,
    error?: string,
    condominioId?: number,
  ) {
    const n = (
      await this.ds.query(
        `SELECT * FROM solicitud_acceso_notificaciones
          WHERE proveedor_msg_id = $1 AND ($2::int IS NULL OR condominio_id = $2::int) LIMIT 1`,
        [msgId, condominioId ?? null],
      )
    )[0];
    if (!n) return;
    const s = { id: n.id_solicitud, condominio_id: n.condominio_id };
    if (status === 'delivered' || status === 'read') {
      const r = filas(
        await this.ds.query(
          `UPDATE solicitud_acceso_notificaciones SET estado = 'ENTREGADA', actualizado_en = now()
            WHERE id = $1 AND estado = 'ENVIADA' RETURNING id`,
          [n.id],
        ),
      );
      if (r.length)
        await this.evento(
          s,
          'NOTIFICACION_ENTREGADA',
          { tipo: 'PROVEEDOR' },
          {
            detalle: { destinatario: n.destinatario },
          },
        );
    } else if (status === 'failed') {
      const r = filas(
        await this.ds.query(
          `UPDATE solicitud_acceso_notificaciones SET estado = 'FALLIDA', error = $2, actualizado_en = now()
            WHERE id = $1 AND estado IN ('ENVIADA','ENTREGADA') RETURNING id`,
          [n.id, error?.slice(0, 500) ?? null],
        ),
      );
      if (!r.length) return;
      await this.evento(
        s,
        'NOTIFICACION_FALLIDA',
        { tipo: 'PROVEEDOR' },
        {
          detalle: { destinatario: n.destinatario, error },
        },
      );
      const sol = await this.cargar(s.condominio_id, s.id);
      const paso = sol.plan[sol.paso_actual];
      if (
        sol.estado === 'PENDIENTE' &&
        !n.informativa &&
        paso &&
        esPasoWhatsApp(paso) &&
        rolDelPaso(paso) === n.destinatario
      )
        await this.siguiente(sol, 'Entrega de WhatsApp fallida');
    }
  }

  async responderPorToken(
    token: string,
    decision: 'SI' | 'NO',
    desde: string,
    condominioId?: number,
  ) {
    const n = (
      await this.ds.query(
        `SELECT * FROM solicitud_acceso_notificaciones
          WHERE token_hash = $1 AND NOT informativa
            AND ($2::int IS NULL OR condominio_id = $2::int)`,
        [hash(token), condominioId ?? null],
      )
    )[0];
    if (!n) return false;
    // La respuesta debe venir del mismo número al que se envió la solicitud.
    if (desde.replace(/\D/g, '') !== String(n.telefono).replace(/\D/g, '')) {
      this.logger.warn(
        `Respuesta WhatsApp desde un número distinto (notif ${n.id})`,
      );
      return false;
    }
    const sol = await this.cargar(n.condominio_id, n.id_solicitud);
    const actor: Actor = { tipo: 'RESPONSABLE', nombre: n.nombre_destinatario };
    await this.ds.query(
      `UPDATE solicitud_acceso_notificaciones SET estado = 'RESPONDIDA', actualizado_en = now() WHERE id = $1`,
      [n.id],
    );
    if (!ESTADOS_ABIERTOS.includes(sol.estado)) {
      await this.evento(sol, 'RESPUESTA_TARDIA_IGNORADA', actor, {
        detalle: { decision, estado_actual: sol.estado },
      });
      return true;
    }
    if (decision === 'SI')
      await this.resolverFinal(sol, ESTADOS_ABIERTOS, 'AUTORIZADA', {
        via: 'WHATSAPP',
        texto: n.nombre_destinatario,
        actor,
        motivo: 'Respuesta por WhatsApp',
      });
    else
      await this.rechazarPorResponsable(
        sol,
        'WHATSAPP',
        actor,
        'Rechazo por WhatsApp',
      );
    return true;
  }

  private async rechazarPorResponsable(
    s: SolicitudAcceso,
    via: string,
    actor: Actor,
    motivo: string,
  ) {
    const ok = await this.resolverFinal(s, ESTADOS_ABIERTOS, 'RECHAZADA', {
      via,
      texto: null,
      actor,
      motivo,
    });
    const trat = (s.config_snapshot?.config as ConfigAcceso)
      ?.tratamiento_rechazo;
    if (ok && trat === 'DENEGAR_NOTIFICAR_ADMIN') {
      await this.ds.query(
        `UPDATE solicitudes_acceso SET alerta_admin = TRUE WHERE id = $1 AND condominio_id = $2`,
        [s.id, s.condominio_id],
      );
      await this.evento(s, 'ALERTA_ADMIN', ACTOR_SISTEMA, {
        motivo: 'Visita rechazada por el responsable',
      });
    }
  }

  // ───────────────────────── acciones del guardia ─────────────────────────
  async registrarLlamada(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    dto: RegistrarLlamadaDto,
  ) {
    await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    if (s.estado !== 'PENDIENTE')
      throw new ConflictException('La solicitud ya no está pendiente.');
    const idx = s.plan.findIndex(
      (p) => esPasoLlamada(p) && rolDelPaso(p) === dto.contacto,
    );
    if (idx < 0 || idx > s.paso_actual)
      throw new BadRequestException(
        'Ese contacto aún no corresponde según el procedimiento del condominio.',
      );
    const { principal, segundo } = await this.contactos.resolver(
      cid,
      s.id_casa!,
    );
    const c = dto.contacto === 'PRINCIPAL' ? principal : segundo;
    const actor = this.actorDe(user);
    await this.evento(s, 'CONTACTO_TELEFONICO', actor, {
      motivo: dto.observacion ?? null,
      detalle: {
        contacto: dto.contacto,
        resultado: dto.resultado,
        telefono: enmascararTelefono(c?.telefono),
      },
    });
    if (dto.contacto === 'SEGUNDO')
      await this.evento(s, 'SEGUNDO_RESPONSABLE_CONTACTADO', actor, {
        detalle: { canal: 'LLAMADA', resultado: dto.resultado },
      });
    if (dto.resultado === 'AUTORIZO') {
      const ok = await this.resolverFinal(s, ['PENDIENTE'], 'AUTORIZADA', {
        via: 'LLAMADA',
        texto: c?.nombre ?? dto.contacto,
        actor,
        motivo: dto.observacion ?? 'Autorizado por llamada telefónica',
      });
      if (!ok) throw new ConflictException('La solicitud cambió de estado.');
    } else if (dto.resultado === 'RECHAZO') {
      await this.rechazarPorResponsable(
        s,
        'LLAMADA',
        actor,
        dto.observacion ?? 'Rechazado por llamada telefónica',
      );
    } else if (idx === s.paso_actual) {
      await this.siguiente(s, `Llamada sin éxito (${dto.resultado})`);
    }
    return this.vistaGuardia(cid, user, id);
  }

  async reenviarWhatsapp(cid: number, user: UsuarioAutenticado, id: number) {
    await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    const paso = s.plan[s.paso_actual];
    if (s.estado !== 'PENDIENTE' || !paso || !esPasoWhatsApp(paso))
      throw new ConflictException(
        'No hay una notificación de WhatsApp activa para reenviar.',
      );
    const rol = rolDelPaso(paso);
    const n = await this.ds.query(
      `SELECT count(*)::int AS n FROM solicitud_acceso_notificaciones
        WHERE condominio_id = $1 AND id_solicitud = $2 AND destinatario = $3 AND NOT informativa`,
      [cid, id, rol],
    );
    if (n[0].n >= 3)
      throw new ConflictException(
        'Se alcanzó el máximo de reenvíos. Continúa con llamada.',
      );
    const ok = await this.notificar(s, rol, false);
    return { ok, ...(await this.vistaGuardia(cid, user, id)) };
  }

  async denegar(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    motivo: string,
  ) {
    await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    const ok = await this.resolverFinal(
      s,
      ['PENDIENTE', 'SIN_RESPUESTA', 'AUTORIZADA', 'EXCEPCION'],
      'DENEGADA',
      { via: 'GUARDIA', texto: null, actor: this.actorDe(user), motivo },
    );
    if (!ok) throw new ConflictException('La solicitud ya fue resuelta.');
    return this.vistaGuardia(cid, user, id);
  }

  async cancelar(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    motivo: string,
  ) {
    await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    const ok = await this.resolverFinal(
      s,
      ['PENDIENTE', 'SIN_RESPUESTA', 'AUTORIZADA', 'EXCEPCION'],
      'CANCELADA',
      { via: 'GUARDIA', texto: null, actor: this.actorDe(user), motivo },
    );
    if (!ok) throw new ConflictException('La solicitud ya fue resuelta.');
    return this.vistaGuardia(cid, user, id);
  }

  /** Excepción: solo si el condominio la permite Y el guardia tiene el permiso. Siempre con motivo. */
  async excepcion(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    motivo: string,
  ) {
    const g = await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    const accion = (s.config_snapshot?.config as ConfigAcceso)
      ?.accion_sin_respuesta;
    if (s.estado !== 'SIN_RESPUESTA')
      throw new ConflictException(
        'Solo se puede aplicar una excepción cuando los responsables no respondieron.',
      );
    if (accion !== 'EXCEPCION_GUARDIA')
      throw new ForbiddenException(
        'El procedimiento de este condominio no permite excepciones del guardia.',
      );
    if (!g.puede_autorizar_excepciones)
      throw new ForbiddenException(
        'No tienes permiso para autorizar excepciones.',
      );
    const actor = this.actorDe(user);
    const ok = await this.resolverFinal(s, ['SIN_RESPUESTA'], 'EXCEPCION', {
      via: 'EXCEPCION_GUARDIA',
      texto: `Excepción: guardia ${g.nombre}`,
      actor,
      motivo,
    });
    if (!ok) throw new ConflictException('La solicitud cambió de estado.');
    await this.evento(s, 'EXCEPCION_GUARDIA', actor, { motivo });
    await this.ds.query(
      `UPDATE solicitudes_acceso SET alerta_admin = TRUE WHERE id = $1 AND condominio_id = $2`,
      [id, cid],
    );
    return this.vistaGuardia(cid, user, id);
  }

  async confirmarIngreso(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    envio: Pick<AutorizacionVerbalDto, 'clave_envio' | 'acompanantes'> = {},
  ) {
    await this.guardiaDe(cid, user);
    const s = await this.cargar(cid, id);
    if (!ESTADOS_HABILITAN_INGRESO.includes(s.estado))
      throw new ForbiddenException(
        'El ingreso no está autorizado: no se puede registrar.',
      );
    const claim = filas(
      await this.ds.query(
        `UPDATE solicitudes_acceso SET estado = 'INGRESADA', actualizado_en = now()
          WHERE id = $1 AND condominio_id = $2 AND estado = ANY($3::text[]) RETURNING id`,
        [id, cid, ESTADOS_HABILITAN_INGRESO],
      ),
    );
    if (!claim.length)
      throw new ConflictException('El ingreso ya fue registrado.');
    try {
      // Con QR anticipado el ingreso ya se guardó al validar el código: se liga, no se duplica.
      const [previo] = s.id_autorizacion_qr
        ? await this.ds.query(
            `SELECT id FROM registros_ingreso
              WHERE id_autorizacion_qr = $1 AND condominio_id = $2 ORDER BY id LIMIT 1`,
            [s.id_autorizacion_qr, cid],
          )
        : [];
      const reg =
        previo ??
        (await this.registros.create(
          {
            nombre: s.nombre_visita ?? undefined,
            rut: s.rut ?? undefined,
            patente: s.patente ?? undefined,
            tipo_vehiculo: s.tipo_vehiculo ?? undefined,
            autorizado_por:
              s.autorizado_por_texto ?? 'Procedimiento de contingencia',
            lugar_destino: s.lugar_destino,
            tipo_visita: s.tipo_visita as any,
            id_autorizacion_qr: s.id_autorizacion_qr ?? undefined,
            ...envio,
          },
          user.id_guardia,
          cid,
          { viaSolicitud: true },
        ));
      await this.ds.query(
        `UPDATE solicitudes_acceso SET id_registro_ingreso = $3 WHERE id = $1 AND condominio_id = $2`,
        [id, cid, reg.id],
      );
      await this.evento(s, 'INGRESO_REGISTRADO', this.actorDe(user), {
        detalle: { id_registro_ingreso: reg.id, via: s.via_autorizacion },
      });
    } catch (e) {
      await this.ds.query(
        `UPDATE solicitudes_acceso SET estado = $3 WHERE id = $1 AND condominio_id = $2
            AND estado = 'INGRESADA' AND id_registro_ingreso IS NULL`,
        [id, cid, s.estado],
      );
      throw e;
    }
    return this.vistaGuardia(cid, user, id);
  }

  // ───────────────────────── acciones del administrador ─────────────────────────
  async decisionAdmin(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    dto: DecisionAdminDto,
  ) {
    const s = await this.cargar(cid, id);
    const ok = await this.resolverFinal(
      s,
      ESTADOS_ABIERTOS,
      dto.decision === 'AUTORIZAR' ? 'AUTORIZADA' : 'DENEGADA',
      {
        via: 'ADMIN',
        texto: `Administrador ${user.nombre}`,
        actor: this.actorDe(user),
        motivo: dto.motivo,
      },
    );
    if (!ok) throw new ConflictException('La solicitud ya fue resuelta.');
    return this.detalle(cid, id);
  }

  // ───────────────────────── consultas ─────────────────────────
  async activasGuardia(cid: number, user: UsuarioAutenticado) {
    await this.procesarVencidas(cid);
    const ids = await this.ds.query(
      `SELECT id FROM solicitudes_acceso
        WHERE condominio_id = $1 AND estado NOT IN ('RECHAZADA','DENEGADA','INGRESADA','CANCELADA')
          AND creado_en > now() - interval '24 hours'
        ORDER BY creado_en DESC LIMIT 50`,
      [cid],
    );
    return Promise.all(
      ids.map((x: any) => this.vistaGuardia(cid, user, x.id, false)),
    );
  }

  async vistaGuardia(
    cid: number,
    user: UsuarioAutenticado,
    id: number,
    refrescar = true,
  ) {
    if (refrescar) await this.procesarVencidas(cid);
    const s = await this.cargar(cid, id);
    const cfg = (s.config_snapshot?.config ?? {}) as Partial<ConfigAcceso>;
    const { principal, segundo } = s.id_casa
      ? await this.contactos.resolver(cid, s.id_casa)
      : { principal: null, segundo: null };
    const notifs = await this.ds.query(
      `SELECT DISTINCT ON (destinatario) destinatario, estado, error, actualizado_en
         FROM solicitud_acceso_notificaciones
        WHERE condominio_id = $1 AND id_solicitud = $2 AND NOT informativa
        ORDER BY destinatario, id DESC`,
      [cid, id],
    );
    const g = user.id_guardia
      ? (
          await this.ds.query(
            `SELECT puede_autorizar_excepciones AS p FROM guardias WHERE id = $1 AND condominio_id = $2`,
            [user.id_guardia, cid],
          )
        )[0]
      : null;
    const ahora = new Date();
    const paso = s.plan[s.paso_actual];
    const restantes =
      s.estado === 'PENDIENTE'
        ? segundosRestantes(paso, new Date(s.paso_iniciado_en), ahora)
        : null;

    const acciones: string[] = [];
    if (s.estado === 'PENDIENTE') {
      if (s.plan.some((p, i) => esPasoLlamada(p) && i <= s.paso_actual))
        acciones.push('REGISTRAR_LLAMADA');
      if (paso && esPasoWhatsApp(paso)) acciones.push('REENVIAR_WHATSAPP');
      acciones.push('DENEGAR', 'CANCELAR');
    } else if (s.estado === 'SIN_RESPUESTA') {
      if (cfg.accion_sin_respuesta === 'EXCEPCION_GUARDIA' && g?.p)
        acciones.push('APLICAR_EXCEPCION');
      acciones.push('DENEGAR', 'CANCELAR');
    } else if (ESTADOS_HABILITAN_INGRESO.includes(s.estado)) {
      acciones.push('CONFIRMAR_INGRESO', 'DENEGAR', 'CANCELAR');
    }

    return {
      id: s.id,
      estado: s.estado,
      es_emergencia: s.es_emergencia,
      visitante: {
        nombre: s.nombre_visita,
        rut: s.rut,
        patente: s.patente,
        tipo_vehiculo: s.tipo_vehiculo,
        tipo_visita: s.tipo_visita,
      },
      vivienda: { id_casa: s.id_casa, descripcion: s.lugar_destino },
      responsable_principal: principal,
      segundo_responsable: cfg.usa_segundo_responsable ? segundo : null,
      estado_notificacion: notifs,
      estado_autorizacion: {
        estado: s.estado,
        via: s.via_autorizacion,
        autorizado_por: s.autorizado_por_texto,
        motivo: s.decision_motivo,
        decidido_en: s.decidido_en,
      },
      tiempo_transcurrido_seg: Math.floor(
        (ahora.getTime() - new Date(s.creado_en).getTime()) / 1000,
      ),
      segundos_restantes_paso: restantes,
      proxima_accion: this.proximaAccion(
        s,
        paso,
        principal,
        segundo,
        cfg,
        !!g?.p,
        restantes,
      ),
      acciones_permitidas: acciones,
      instrucciones_guardia: cfg.instrucciones_guardia ?? null,
      protocolo_emergencia: cfg.emergencia_habilitada
        ? {
            instrucciones: cfg.emergencia_instrucciones ?? null,
            contactos: cfg.emergencia_contactos ?? [],
          }
        : null,
      creado_en: s.creado_en,
    };
  }

  private proximaAccion(
    s: SolicitudAcceso,
    paso: Paso | undefined,
    principal: any,
    segundo: any,
    cfg: Partial<ConfigAcceso>,
    puedeExcepcion: boolean,
    restantes: number | null,
  ) {
    const nombre = (p: Paso) =>
      (rolDelPaso(p) === 'PRINCIPAL' ? principal : segundo)?.nombre ??
      'el responsable';
    switch (s.estado) {
      case 'AUTORIZADA':
      case 'EXCEPCION':
        return {
          codigo: 'CONFIRMAR_INGRESO',
          texto: 'Autorizado: registra el ingreso de la visita.',
        };
      case 'RECHAZADA':
      case 'DENEGADA':
        return { codigo: 'NO_PERMITIR', texto: 'NO permitas el ingreso.' };
      case 'INGRESADA':
      case 'CANCELADA':
        return { codigo: 'NINGUNA', texto: 'Sin acciones pendientes.' };
      case 'SIN_RESPUESTA':
        if (cfg.accion_sin_respuesta === 'EXCEPCION_GUARDIA')
          return puedeExcepcion
            ? {
                codigo: 'APLICAR_EXCEPCION',
                texto:
                  'Nadie respondió. Puedes aplicar una excepción indicando el motivo, o denegar el ingreso.',
              }
            : {
                codigo: 'ESPERAR_ADMIN',
                texto:
                  'Nadie respondió y no tienes permiso de excepción. Avisa al administrador; no permitas el ingreso.',
              };
        return {
          codigo: 'ESPERAR_ADMIN',
          texto:
            'Nadie respondió. Se avisó al administrador; no permitas el ingreso hasta recibir su decisión.',
        };
      default:
        if (!paso)
          return {
            codigo: 'ESPERAR',
            texto: 'Aplicando el procedimiento del condominio…',
          };
        return esPasoWhatsApp(paso)
          ? {
              codigo: 'ESPERAR_WHATSAPP',
              texto: `Esperando respuesta de WhatsApp de ${nombre(paso)}${restantes != null ? ` (${Math.max(restantes, 0)} s)` : ''}.`,
            }
          : {
              codigo: 'LLAMAR',
              texto: `Llama a ${nombre(paso)} y registra el resultado${restantes != null ? ` (${Math.max(restantes, 0)} s)` : ''}.`,
            };
    }
  }

  /** Historial para el administrador (teléfonos enmascarados). */
  async historial(
    cid: number,
    f: {
      estado?: string;
      desde?: string;
      hasta?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const p: any[] = [cid];
    let w = 'condominio_id = $1';
    if (f.estado) {
      p.push(f.estado);
      w += ` AND estado = $${p.length}`;
    }
    for (const [k, op] of [
      ['desde', '>='],
      ['hasta', '<='],
    ] as const) {
      const v = f[k];
      if (!v) continue;
      const d = new Date(v);
      if (Number.isNaN(d.getTime()))
        throw new BadRequestException(
          `El valor de "${k}" no es una fecha válida.`,
        );
      p.push(d);
      w += ` AND creado_en ${op} $${p.length}`;
    }
    p.push(
      Math.min(Math.max(f.limit ?? 50, 1), 200),
      Math.max(f.offset ?? 0, 0),
    );
    return this.ds.query(
      `SELECT id, estado, tipo_visita, nombre_visita, lugar_destino, es_emergencia, via_autorizacion,
              autorizado_por_texto, decision_motivo, decidido_por_rol, guardia_nombre, alerta_admin,
              creado_en, decidido_en
         FROM solicitudes_acceso WHERE ${w}
        ORDER BY creado_en DESC LIMIT $${p.length - 1} OFFSET $${p.length}`,
      p,
    );
  }

  async excepciones(cid: number, limit = 100) {
    return this.ds.query(
      `SELECT s.id, s.estado, s.via_autorizacion, s.lugar_destino, s.nombre_visita, s.guardia_nombre,
              s.decision_motivo AS motivo, s.decidido_por_usuario_id, s.decidido_en, s.creado_en
         FROM solicitudes_acceso s
        WHERE s.condominio_id = $1 AND s.via_autorizacion IN ('EXCEPCION_GUARDIA','EMERGENCIA')
        ORDER BY s.creado_en DESC LIMIT $2`,
      [cid, Math.min(Math.max(limit, 1), 500)],
    );
  }

  async alertasAdmin(cid: number) {
    return this.ds.query(
      `SELECT id, estado, lugar_destino, nombre_visita, creado_en FROM solicitudes_acceso
        WHERE condominio_id = $1 AND alerta_admin AND estado IN ('SIN_RESPUESTA','PENDIENTE','EXCEPCION','RECHAZADA')
          AND creado_en > now() - interval '24 hours' ORDER BY creado_en DESC`,
      [cid],
    );
  }

  async detalle(cid: number, id: number) {
    const s = await this.cargar(cid, id);
    const eventos = await this.ds.query(
      `SELECT id, tipo, actor_tipo, actor_usuario_id, actor_nombre, motivo, detalle, fecha
         FROM solicitud_acceso_eventos WHERE condominio_id = $1 AND id_solicitud = $2
        ORDER BY fecha, id`,
      [cid, id],
    );
    const notificaciones = await this.ds.query(
      `SELECT id, destinatario, nombre_destinatario, canal, telefono, estado, informativa, error, creado_en, actualizado_en
         FROM solicitud_acceso_notificaciones WHERE condominio_id = $1 AND id_solicitud = $2 ORDER BY id`,
      [cid, id],
    );
    const { plan, config_snapshot, ...resto } = s;
    return {
      ...resto,
      plan: plan.map((p) => p.tipo),
      version_config: config_snapshot?.version ?? null,
      notificaciones: notificaciones.map((n: any) => ({
        ...n,
        telefono: enmascararTelefono(n.telefono),
      })),
      eventos,
    };
  }
}
