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
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { PermitirSinSuscripcion } from '../suscripcion/permitir-sin-suscripcion.decorator';
import { CuentaService } from './cuenta.service';
import { entregarSesion, tokenDePeticion } from '../auth/sesion-cookie';
import { RecuperacionService } from './recuperacion.service';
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
  constructor(private readonly service: CuentaService) {}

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
}
