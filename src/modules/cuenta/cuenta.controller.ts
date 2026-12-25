import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
  Query,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { PermitirSinSuscripcion } from '../suscripcion/permitir-sin-suscripcion.decorator';
import { CuentaService } from './cuenta.service';
import { DerechosService } from './derechos.service';
import {
  AceptarPoliticaDto,
  MarcarTutorialDto,
  SolicitudDerechoDto,
} from './dto/derechos.dto';
import { PoliticaService } from './politica.service';
import { TutorialService } from './tutorial.service';
import { entregarSesion, tokenDePeticion } from '../auth/sesion-cookie';
import { RecuperacionService } from './recuperacion.service';
import { EliminacionService } from './eliminacion.service';
import { EliminarCuentaDto } from './dto/eliminar-cuenta.dto';
import {
  ActualizarCuentaDto,
  CambiarPasswordPropiaDto,
  RestablecerPasswordDto,
  SolicitarCodigoDto,
} from './dto/cuenta.dto';

type Peticion = {
  user: UsuarioAutenticado;
  headers: Record<string, string | undefined>;
};
const tokenDe = (req: Peticion) => tokenDePeticion(req);

/** Recuperación de contraseña (público). */
@ApiTags('Auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class RecuperacionController {
  constructor(private readonly service: RecuperacionService) {}

  @Post('recuperar')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Enviar un código de verificación al correo' })
  solicitar(@Body() dto: SolicitarCodigoDto) {
    return this.service.solicitar(dto.email);
  }

  @Post('restablecer')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Definir una contraseña nueva con el código recibido',
  })
  restablecer(@Body() dto: RestablecerPasswordDto) {
    return this.service.restablecer(dto);
  }
}

/** "Mi cuenta": disponible para todos los roles, aun con la suscripción pendiente. */
@ApiTags('Mi cuenta')
@ApiBearerAuth()
@Controller('cuenta')
@UseGuards(JwtAuthGuard)
@PermitirSinSuscripcion()
export class CuentaController {
  constructor(
    private readonly service: CuentaService,
    private readonly derechos: DerechosService,
    private readonly politica: PoliticaService,
    private readonly tutorial: TutorialService,
    private readonly eliminacion: EliminacionService,
  ) {}

  /** El administrador que paga el servicio da de baja su cuenta: cobro detenido ya, datos borrados tras la gracia. */
  @Post('eliminar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Eliminar mi cuenta y el condominio (baja inmediata; borrado tras plazo de gracia)',
  })
  eliminar(@Req() req: Peticion, @Body() dto: EliminarCuentaDto) {
    return this.eliminacion.solicitar(req.user, dto);
  }

  @Get()
  ver(@Req() req: Peticion) {
    return this.service.ver(req.user);
  }

  @Patch()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async actualizar(
    @Req() req: Peticion,
    @Body() dto: ActualizarCuentaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.service.actualizar(req.user, dto, tokenDe(req));
    return entregarSesion(req, res, r);
  }

  @Put('password')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async cambiarPassword(
    @Req() req: Peticion,
    @Body() dto: CambiarPasswordPropiaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.service.cambiarPassword(req.user, dto, tokenDe(req));
    return entregarSesion(req, res, r);
  }

  /** Acceso y portabilidad: descarga de los datos personales de quien consulta. */
  @Get('politica')
  @ApiOperation({
    summary: '¿Aceptó esta persona los términos y la política vigentes?',
  })
  estadoPolitica(@Req() req: Peticion) {
    return this.politica.estado(req.user);
  }

  @Post('politica/aceptar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @ApiOperation({
    summary: 'Aceptar los términos de uso y la política de privacidad vigentes',
  })
  aceptarPolitica(@Req() req: Peticion, @Body() dto: AceptarPoliticaDto) {
    return this.politica.aceptar(req.user, dto.version);
  }

  /** Tutorial guiado: ¿ya lo vio esta persona? (se recuerda en el servidor, no en el navegador). */
  @Get('tutorial')
  @ApiOperation({ summary: '¿Ya vio esta persona el tutorial guiado vigente?' })
  estadoTutorial(@Req() req: Peticion, @Query('recorrido') recorrido?: string) {
    return this.tutorial.estado(req.user, recorrido);
  }

  @Post('tutorial')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @ApiOperation({
    summary: 'Marcar el tutorial guiado como completado u omitido',
  })
  marcarTutorial(@Req() req: Peticion, @Body() dto: MarcarTutorialDto) {
    return this.tutorial.marcarVisto(req.user, dto.estado, dto.recorrido);
  }

  @Get('mis-datos')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Descargar mis datos personales (acceso / portabilidad)',
  })
  exportar(@Req() req: Peticion) {
    return this.derechos.exportar(req.user);
  }

  @Get('solicitudes-derechos')
  @ApiOperation({
    summary: 'Mis solicitudes de derechos sobre datos personales',
  })
  solicitudes(@Req() req: Peticion) {
    return this.derechos.listar(req.user);
  }

  /** Rectificación, supresión, oposición, bloqueo, etc. Se registra con plazo de 30 días. */
  @Post('solicitudes-derechos')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Ejercer un derecho sobre mis datos personales' })
  solicitar(@Req() req: Peticion, @Body() dto: SolicitudDerechoDto) {
    return this.derechos.solicitar(req.user, dto);
  }
}
