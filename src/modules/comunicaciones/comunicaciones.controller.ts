import { DataSource } from 'typeorm';
import { traducirPara } from '../../common/terminologia/unidad';
import {
  BadRequestException,
  Body,
  Controller,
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { WhatsAppService } from '../acceso/whatsapp.service';
import { ComunicacionesConfigService } from './comunicaciones-config.service';
import { MailService } from './mail.service';
import { CorreoEntranteService } from './correo-entrante.service';
import { Canal, MensajesService } from './mensajes.service';
import {
  GuardarCorreoDto,
  GuardarWhatsAppDto,
  NuevoCorreoDto,
  ProbarCorreoDto,
  ProbarWhatsAppDto,
  ResponderDto,
} from './dto/comunicaciones.dto';

type Peticion = { user: UsuarioAutenticado };

/** Panel del administrador: "Configuración de comunicaciones". */
@ApiTags('Comunicaciones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
@Controller('comunicaciones/admin')
export class ComunicacionesController {
  constructor(
    private readonly config: ComunicacionesConfigService,
    private readonly mail: MailService,
    private readonly entrante: CorreoEntranteService,
    private readonly mensajes: MensajesService,
    private readonly wa: WhatsAppService,
    private readonly ds: DataSource,
  ) {}

  @Get('config')
  @ApiOperation({
    summary: 'Configuración de correo y WhatsApp (sin secretos)',
  })
  ver(@CondominioId() cid: number) {
    return this.config.vista(cid);
  }

  @Put('correo')
  guardarCorreo(
    @CondominioId() cid: number,
    @Req() req: Peticion,
    @Body() dto: GuardarCorreoDto,
  ) {
    return this.config.guardarCorreo(cid, req.user.id, dto);
  }

  @Put('whatsapp')
  guardarWhatsApp(
    @CondominioId() cid: number,
    @Req() req: Peticion,
    @Body() dto: GuardarWhatsAppDto,
  ) {
    return this.config.guardarWhatsApp(cid, req.user.id, dto);
  }

  @Post('correo/probar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @ApiOperation({
    summary: 'Envía un correo de prueba con la configuración guardada',
  })
  async probarCorreo(
    @CondominioId() cid: number,
    @Body() dto: ProbarCorreoDto,
  ) {
    const servidor = this.mail.servidorDe(await this.config.fila(cid));
    if (!servidor) {
      throw new BadRequestException(
        'Completa y guarda el servidor SMTP, el remitente y la contraseña.',
      );
    }
    const r = await this.mail.enviar(servidor, {
      para: dto.destinatario,
      asunto: 'Correo de prueba de REGISTERIA',
      texto: await traducirPara(
        this.ds,
        cid,
        'Si lees este mensaje, el envío de correo de tu condominio funciona.',
      ),
    });
    if (!r.ok) throw new BadRequestException(`No se pudo enviar: ${r.error}`);
    return {
      ok: true,
      mensaje: `Correo de prueba enviado a ${dto.destinatario}.`,
    };
  }

  @Post('correo/probar-entrada')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  probarEntrada(@CondominioId() cid: number) {
    return this.entrante.probar(cid);
  }

  @Post('whatsapp/probar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @ApiOperation({
    summary:
      'Comprueba las credenciales y, si se indica un teléfono, envía un mensaje',
  })
  async probarWhatsApp(
    @CondominioId() cid: number,
    @Body() dto: ProbarWhatsAppDto,
  ) {
    const f = await this.config.fila(cid);
    const token = f ? this.config.secreto(f, 'wa_token') : null;
    if (!f?.wa_phone_number_id || !token) {
      throw new BadRequestException(
        'Guarda primero el ID del número y el token.',
      );
    }
    const info = await this.config.consultarNumero(f.wa_phone_number_id, token);
    let mensaje =
      `Credenciales correctas: ${info.nombre ?? 'número'} ${info.numero ?? ''}`.trim() +
      '.';
    if (dto.telefono) {
      if (!f.wa_activo) {
        throw new BadRequestException(
          'Activa WhatsApp antes de enviar un mensaje de prueba.',
        );
      }
      const r = await this.wa.enviar({
        condominioId: cid,
        telefono: dto.telefono,
        texto: 'Mensaje de prueba de REGISTERIA.',
      });
      if (!r.ok) throw new BadRequestException(`No se pudo enviar: ${r.error}`);
      mensaje +=
        ' Meta aceptó el mensaje; solo se entrega si esa persona te escribió en las últimas 24 horas.';
    }
    return { ok: true, mensaje };
  }

  @Get('mensajes')
  listar(
    @CondominioId() cid: number,
    @Query('canal') canal?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    if (canal && canal !== 'EMAIL' && canal !== 'WHATSAPP') {
      throw new BadRequestException('Canal no válido.');
    }
    return this.mensajes.listar(
      cid,
      (canal || undefined) as Canal | undefined,
      Number(limit ?? 30),
      Number(offset ?? 0),
    );
  }

  @Post('mensajes/sincronizar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  sincronizar(@CondominioId() cid: number) {
    return this.entrante.sincronizar(cid);
  }

  @Post('mensajes/correo')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  nuevoCorreo(
    @CondominioId() cid: number,
    @Req() req: Peticion,
    @Body() dto: NuevoCorreoDto,
  ) {
    return this.mensajes.enviarCorreo(cid, req.user.id, dto);
  }

  @Post('mensajes/:id/leido')
  @HttpCode(200)
  leido(@CondominioId() cid: number, @Param('id', ParseIntPipe) id: number) {
    return this.mensajes.marcarLeido(cid, id);
  }

  @Post('mensajes/:id/responder')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  responder(
    @CondominioId() cid: number,
    @Req() req: Peticion,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResponderDto,
  ) {
    return this.mensajes.responder(cid, req.user.id, id, dto.texto);
  }
}
