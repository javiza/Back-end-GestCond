import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { MercadoPagoClient } from './mercadopago.client';
import { PermitirSinSuscripcion } from './permitir-sin-suscripcion.decorator';
import { SuscripcionService } from './suscripcion.service';

@ApiTags('Suscripción')
@Controller('suscripcion')
@PermitirSinSuscripcion()
export class SuscripcionController {
  constructor(
    private readonly service: SuscripcionService,
    private readonly mp: MercadoPagoClient,
  ) {}

  @Get('estado')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Estado de la suscripción de la comunidad' })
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

  @Post('pago/iniciar')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Devuelve la URL de Mercado Pago para autorizar' })
  iniciar(@CondominioId() condominioId: number, @Req() req) {
    return this.service.iniciarPago(condominioId, req.user.id);
  }

  @Post('verificar')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Consulta a Mercado Pago el estado del pago' })
  verificar(@CondominioId() condominioId: number) {
    return this.service.verificar(condominioId);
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

  /** Aviso público de Mercado Pago. Solo provoca una consulta a su API. */
  @Post('mp/webhook')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async webhook(@Req() req: Request) {
    const cuerpo: any = req.body ?? {};
    const tipo = String(req.query.type ?? cuerpo.type ?? '');
    const id = String(req.query['data.id'] ?? cuerpo.data?.id ?? '');
    if (!id || id.length > 120) return { ok: true };
    const firma = req.headers['x-signature'] as string | undefined;
    const requestId = req.headers['x-request-id'] as string | undefined;
    if (!this.mp.firmaValida(firma, requestId, id)) {
      throw new UnauthorizedException('Firma no válida.');
    }
    await this.service.notificacion(tipo, id);
    return { ok: true };
  }
}
