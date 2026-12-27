import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { DerechosAdminService } from './derechos-admin.service';
import {
  GestionarSolicitudDto,
  ORIGENES_SOLICITUD,
  RegistrarSolicitudTitularDto,
} from './dto/derechos-admin.dto';
import type { OrigenSolicitud } from './dto/derechos-admin.dto';

/** Panel de la administración para atender solicitudes de derechos sobre datos personales. */
@ApiTags('Derechos de datos (administración)')
@ApiBearerAuth()
@Controller('derechos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
export class DerechosAdminController {
  constructor(private readonly service: DerechosAdminService) {}

  @Get('solicitudes')
  @ApiOperation({
    summary: 'Solicitudes de derechos de la comunidad (con plazo y vencimiento)',
  })
  listar(@CondominioId() cid: number, @Query('estado') estado?: string) {
    return this.service.listar(cid, estado);
  }

  @Post('solicitudes')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Registrar la solicitud de una persona sin cuenta (visita, proveedor…)',
  })
  registrar(
    @CondominioId() cid: number,
    @Req() req: { user: { id: number } },
    @Body() dto: RegistrarSolicitudTitularDto,
  ) {
    return this.service.registrarTitular(cid, req.user.id, dto);
  }

  @Patch('solicitudes/:origen/:id')
  @ApiOperation({
    summary:
      'Responder, rechazar con fundamento o prorrogar (una vez) una solicitud',
  })
  gestionar(
    @CondominioId() cid: number,
    @Req() req: { user: { id: number } },
    @Param('origen', new ParseEnumPipe(ORIGENES_SOLICITUD))
    origen: OrigenSolicitud,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GestionarSolicitudDto,
  ) {
    return this.service.gestionar(origen, id, cid, req.user.id, dto);
  }

  @Post('solicitudes/:origen/:id/supresion')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Ejecutar la supresión (anonimización) de una solicitud de supresión',
  })
  suprimir(
    @CondominioId() cid: number,
    @Req() req: { user: { id: number } },
    @Param('origen', new ParseEnumPipe(ORIGENES_SOLICITUD))
    origen: OrigenSolicitud,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.ejecutarSupresion(origen, id, cid, req.user.id);
  }
}
