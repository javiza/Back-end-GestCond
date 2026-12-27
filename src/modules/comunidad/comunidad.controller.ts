import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import {
  CambiarEstadoComunidadDto,
  CrearComunidadItemDto,
} from './dto/comunidad.dto';
import {
  ComunidadService,
  TIPOS_COMUNIDAD,
  TipoComunidad,
} from './comunidad.service';

function tipoValido(value: string): TipoComunidad {
  const tipo = value?.toUpperCase();
  if (!(TIPOS_COMUNIDAD as readonly string[]).includes(tipo)) {
    throw new BadRequestException(
      `Tipo no válido. Usa: ${TIPOS_COMUNIDAD.join(', ')}.`,
    );
  }
  return tipo as TipoComunidad;
}

@ApiTags('Comunidad')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA, RolUsuario.LOCATARIO)
@Controller('comunidad')
export class ComunidadController {
  constructor(private readonly service: ComunidadService) {}

  @Post(':tipo')
  @ApiOperation({
    summary: 'Crear encomienda, incidente, reserva, mantención o emergencia',
  })
  crear(
    @Req() req,
    @Param('tipo') tipo: string,
    @Body() dto: CrearComunidadItemDto,
  ) {
    return this.service.crear(req.user, tipoValido(tipo), dto);
  }

  @Get(':tipo')
  @ApiOperation({ summary: 'Listar registros operativos de la comunidad' })
  listar(
    @Req() req,
    @Param('tipo') tipo: string,
    @Query('limite') limite?: string,
  ) {
    return this.service.listar(
      req.user,
      tipoValido(tipo),
      Number(limite) || 100,
    );
  }

  @Patch(':id/estado')
  @ApiOperation({ summary: 'Actualizar estado de un registro' })
  cambiarEstado(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoComunidadDto,
  ) {
    return this.service.cambiarEstado(req.user, id, dto);
  }

  @Get('notificaciones/mias')
  @ApiOperation({ summary: 'Consultar notificaciones internas del usuario' })
  notificaciones(@Req() req, @Query('limite') limite?: string) {
    return this.service.listarNotificaciones(req.user, Number(limite) || 50);
  }

  @Patch('notificaciones/:id/leida')
  @ApiOperation({ summary: 'Marcar notificación propia como leída' })
  marcarLeida(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.service.marcarNotificacionLeida(req.user, id);
  }
}
