import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { AccesoConfigService } from './acceso-config.service';
import { CasaContactosService } from './casa-contactos.service';
import { SolicitudesAccesoService } from './solicitudes-acceso.service';
import { WhatsAppService } from './whatsapp.service';
import { ComunicacionesConfigService } from '../comunicaciones/comunicaciones-config.service';
import { MensajesService } from '../comunicaciones/mensajes.service';
import { TrabajosWhatsappService } from '../trabajos/trabajos-whatsapp.service';
import {
  AutorizacionVerbalDto,
  CrearSolicitudDto,
  DecisionAdminDto,
  MotivoDto,
  RegistrarLlamadaDto,
  UpdateConfigAccesoDto,
  UpsertContactoDto,
} from './dto/acceso.dto';

/** Panel del administrador: "Protocolos de acceso". */
@ApiTags('Acceso: administración')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
@Controller('acceso/admin')
export class AccesoAdminController {
  constructor(
    private readonly config: AccesoConfigService,
    private readonly contactos: CasaContactosService,
    private readonly solicitudes: SolicitudesAccesoService,
  ) {}

  @Get('config')
  async verConfig(@CondominioId() cid: number) {
    return this.config.obtener(cid);
  }

  @Put('config')
  async guardarConfig(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Body() dto: UpdateConfigAccesoDto,
  ) {
    return this.config.actualizar(cid, req.user.id, dto);
  }

  @Get('config/historial')
  historialConfig(@CondominioId() cid: number) {
    return this.config.historial(cid);
  }

  @Get('contactos')
  listarContactos(
    @CondominioId() cid: number,
    @Query('id_casa') idCasa?: string,
  ) {
    return this.contactos.listar(cid, idCasa ? Number(idCasa) : undefined);
  }

  /** Todas las personas de contacto de una casa, sin repetidos (residentes, familiares y responsables). */
  @Get('contactos/casa/:idCasa/directorio')
  directorioCasa(
    @CondominioId() cid: number,
    @Param('idCasa', ParseIntPipe) idCasa: number,
  ) {
    return this.contactos.directorio(cid, idCasa);
  }

  @Post('contactos')
  guardarContacto(@CondominioId() cid: number, @Body() dto: UpsertContactoDto) {
    return this.contactos.guardar(cid, dto);
  }

  @Delete('contactos/:id')
  quitarContacto(
    @CondominioId() cid: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.contactos.desactivar(cid, id);
  }

  @Get('solicitudes')
  historial(
    @CondominioId() cid: number,
    @Query('estado') estado?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.solicitudes.historial(cid, {
      estado,
      desde,
      hasta,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('solicitudes/excepciones')
  excepciones(@CondominioId() cid: number) {
    return this.solicitudes.excepciones(cid);
  }

  @Get('solicitudes/alertas')
  alertas(@CondominioId() cid: number) {
    return this.solicitudes.alertasAdmin(cid);
  }

  @Get('solicitudes/:id')
  detalle(@CondominioId() cid: number, @Param('id', ParseIntPipe) id: number) {
    return this.solicitudes.detalle(cid, id);
  }

  @Post('solicitudes/:id/decision')
  @HttpCode(200)
  decision(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DecisionAdminDto,
  ) {
    return this.solicitudes.decisionAdmin(cid, req.user, id, dto);
  }
}

/** Dashboard del guardia: flujo guiado. */
@ApiTags('Acceso: guardia')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.GUARDIA)
@Controller('acceso/guardia')
export class AccesoGuardiaController {
  constructor(
    private readonly config: AccesoConfigService,
    private readonly solicitudes: SolicitudesAccesoService,
  ) {}

  /** Solo lo que el guardia necesita ver de la configuración. */
  @Get('config')
  async verConfig(@CondominioId() cid: number) {
    const c = await this.config.obtener(cid);
    return {
      accion_sin_respuesta: c.accion_sin_respuesta,
      tratamiento_rechazo: c.tratamiento_rechazo,
      usa_segundo_responsable: c.usa_segundo_responsable,
      exigir_autorizacion_previa: c.exigir_autorizacion_previa,
      emergencia_ingreso_inmediato: c.emergencia_ingreso_inmediato,
      tipos_exigidos: c.tipos_exigidos,
      instrucciones_guardia: c.instrucciones_guardia,
      emergencia_habilitada: c.emergencia_habilitada,
      emergencia_instrucciones: c.emergencia_instrucciones,
      emergencia_contactos: c.emergencia_contactos,
    };
  }

  @Post('solicitudes')
  crear(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Body() dto: CrearSolicitudDto,
  ) {
    return this.solicitudes.crear(cid, req.user, dto);
  }

  /** El responsable autorizó de palabra o por teléfono: registra el ingreso real, con bitácora y alerta al admin. */
  @Post('solicitudes/autorizacion-verbal')
  autorizacionVerbal(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Body() dto: AutorizacionVerbalDto,
  ) {
    return this.solicitudes.autorizacionVerbal(cid, req.user, dto);
  }

  @Get('solicitudes/activas')
  activas(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
  ) {
    return this.solicitudes.activasGuardia(cid, req.user);
  }

  @Get('solicitudes/:id')
  ver(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.solicitudes.vistaGuardia(cid, req.user, id);
  }

  @Post('solicitudes/:id/llamada')
  @HttpCode(200)
  llamada(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RegistrarLlamadaDto,
  ) {
    return this.solicitudes.registrarLlamada(cid, req.user, id, dto);
  }

  @Post('solicitudes/:id/reenviar-whatsapp')
  @HttpCode(200)
  reenviar(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.solicitudes.reenviarWhatsapp(cid, req.user, id);
  }

  @Post('solicitudes/:id/denegar')
  @HttpCode(200)
  denegar(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MotivoDto,
  ) {
    return this.solicitudes.denegar(cid, req.user, id, dto.motivo);
  }

  @Post('solicitudes/:id/cancelar')
  @HttpCode(200)
  cancelar(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MotivoDto,
  ) {
    return this.solicitudes.cancelar(cid, req.user, id, dto.motivo);
  }

  @Post('solicitudes/:id/excepcion')
  @HttpCode(200)
  excepcion(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MotivoDto,
  ) {
    return this.solicitudes.excepcion(cid, req.user, id, dto.motivo);
  }

  @Post('solicitudes/:id/confirmar-ingreso')
  @HttpCode(200)
  confirmar(
    @CondominioId() cid: number,
    @Req() req: { user: UsuarioAutenticado },
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.solicitudes.confirmarIngreso(cid, req.user, id);
  }
}

/** Máximo de eventos que se procesan por petición del webhook. */
const MAX_CAMBIOS = 50;

/** Webhook de WhatsApp (público, protegido por verify token y firma HMAC). */
@ApiTags('Acceso: webhook')
@Controller('acceso/webhook/whatsapp')
export class WhatsAppWebhookController {
  constructor(
    private readonly wa: WhatsAppService,
    private readonly solicitudes: SolicitudesAccesoService,
    private readonly comunicaciones: ComunicacionesConfigService,
    private readonly mensajes: MensajesService,
    private readonly trabajos: TrabajosWhatsappService,
  ) {}

  @Get()
  async verificar(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ) {
    if (
      mode === 'subscribe' &&
      typeof token === 'string' &&
      token &&
      (await this.comunicaciones.verifyTokenValido(token))
    )
      return challenge ?? '';
    throw new ForbiddenException();
  }

  @Post()
  @HttpCode(200)
  async recibir(
    @Req()
    req: {
      rawBody?: Buffer;
      headers: Record<string, string | undefined>;
      body: any;
    },
  ) {
    // Cada número puede ser de una app de Meta distinta: la firma se valida con el secreto del
    // dueño del número, y lo recibido solo puede afectar a ese condominio.
    // La petición es pública: se limita el trabajo que puede provocar antes de validar la firma.
    const firma = req.headers['x-hub-signature-256'];
    const cambios: any[] = [];
    if (/^sha256=[0-9a-f]{64}$/i.test(firma ?? '')) {
      const entradas = Array.isArray(req.body?.entry) ? req.body.entry : [];
      for (const entry of entradas.slice(0, MAX_CAMBIOS)) {
        if (Array.isArray(entry?.changes))
          cambios.push(...entry.changes.slice(0, MAX_CAMBIOS));
        if (cambios.length >= MAX_CAMBIOS) break;
      }
    }
    const origenes = new Map<
      string,
      { condominioId?: number; valida: boolean }
    >();
    const validos: { v: any; condominioId?: number }[] = [];
    for (const ch of cambios.slice(0, MAX_CAMBIOS)) {
      const v = ch?.value ?? {};
      const numero = String(v.metadata?.phone_number_id ?? '').slice(0, 32);
      let origen = origenes.get(numero);
      if (!origen) {
        const o = await this.comunicaciones.origenWebhook(numero || undefined);
        origen = {
          condominioId: o.condominioId,
          valida: this.wa.firmaValida(req.rawBody, firma, o.appSecret ?? ''),
        };
        origenes.set(numero, origen);
        // Un envío legítimo de Meta trae pocos números distintos
        if (origenes.size > 5) break;
      }
      if (origen.valida) validos.push({ v, condominioId: origen.condominioId });
    }
    if (!validos.length) throw new ForbiddenException('Firma inválida');

    for (const { v, condominioId } of validos) {
      for (const st of v.statuses ?? []) {
        const error = st.errors?.[0]?.title ?? st.errors?.[0]?.message;
        await this.solicitudes.estadoDeMensaje(
          String(st.id),
          String(st.status),
          error,
          condominioId,
        );
        if (condominioId)
          await this.trabajos.estadoDeMensaje(
            condominioId,
            String(st.id),
            String(st.status),
            Number(st.errors?.[0]?.code) || undefined,
            error,
          );
        if (condominioId)
          await this.mensajes.whatsappEstado(
            condominioId,
            String(st.id),
            String(st.status),
            error,
          );
      }
      for (const m of v.messages ?? []) {
        const id: string | undefined =
          m?.interactive?.button_reply?.id ?? m?.button?.payload;
        const [pref, token, dec] = String(id ?? '').split('|');
        // Respuestas del personal interno a sus trabajos (lista, observación, entrega de avisos)
        if (
          condominioId &&
          pref !== 'SENTRI' &&
          (await this.trabajos.alRecibir(condominioId, m))
        )
          continue;
        if (pref === 'SENTRI' && token && (dec === 'SI' || dec === 'NO')) {
          await this.solicitudes.responderPorToken(
            token,
            dec,
            String(m.from ?? ''),
            condominioId,
          );
        } else if (condominioId) {
          const contacto = (v.contacts ?? []).find(
            (c: any) => c?.wa_id === m?.from,
          );
          await this.mensajes.whatsappRecibido(
            condominioId,
            m,
            contacto?.profile?.name,
          );
        }
      }
    }
    return { ok: true };
  }
}
