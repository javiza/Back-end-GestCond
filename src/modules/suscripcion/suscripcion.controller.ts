import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsBoolean, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { PermitirSinSuscripcion } from './permitir-sin-suscripcion.decorator';
import { SuscripcionService } from './suscripcion.service';

class InscribirTarjetaDto {
  @IsOptional()
  @IsBoolean()
  pagar_ahora?: boolean;
}

@ApiTags('Suscripción')
@Controller('suscripcion')
@PermitirSinSuscripcion()
export class SuscripcionController {
  constructor(private readonly service: SuscripcionService) {}

  @Get('estado')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Estado de la suscripción del condominio' })
  estado(@CondominioId() condominioId: number) {
    return this.service.estado(condominioId);
  }

  @Get('pagos')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Historial de pagos' })
  pagos(@CondominioId() condominioId: number) {
    return this.service.pagos(condominioId);
  }

  @Post('tarjeta/inscribir')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Inicia el registro de tarjeta en Flow (devuelve la URL de redirección)',
  })
  inscribir(
    @CondominioId() condominioId: number,
    @Req() req,
    @Body() dto: InscribirTarjetaDto,
  ) {
    return this.service.iniciarInscripcion(
      condominioId,
      req.user.id,
      dto.pagar_ahora,
    );
  }

  @Post('pagar-ahora')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Cobra ahora el mes con la tarjeta inscrita y activa el plan',
  })
  pagarAhora(@CondominioId() condominioId: number) {
    return this.service.pagarAhora(condominioId);
  }

  @Post('cancelar')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'No renovar: cancela al terminar el periodo o la prueba',
  })
  cancelar(@CondominioId() condominioId: number) {
    return this.service.cancelar(condominioId, true);
  }

  @Post('reactivar')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Deshace la cancelación programada' })
  reactivar(@CondominioId() condominioId: number) {
    return this.service.cancelar(condominioId, false);
  }

  /**
   * Retorno de Flow (el navegador del usuario llega aquí por POST). Es público: la autenticidad se
   * comprueba consultando a Flow el token. Luego redirige al front con el resultado.
   */
  @Post('flow/retorno')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Retorno de Flow tras registrar la tarjeta (público)',
  })
  async retorno(@Body('token') token: string, @Res() res: Response) {
    const resultado = await this.service.confirmarInscripcion(token);
    res.redirect(
      303,
      `${this.service.frontUrl()}/suscripcion?res=${resultado}`,
    );
  }
}
