import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { PorteriaDto, UbicacionDto } from './dto/terreno.dto';
import { TerrenoService } from './terreno.service';

@ApiTags('Terreno')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('terreno')
export class TerrenoController {
  constructor(private readonly service: TerrenoService) {}

  @Get('porterias')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  porterias(@CondominioId() cid: number) {
    return this.service.listarPorterias(cid);
  }

  /** Resumen por portería (últimos 30 días); el front solo lo muestra si hay más de una. */
  @Get('porterias/analisis')
  @Roles(RolUsuario.ADMINISTRADOR)
  analisis(@CondominioId() cid: number) {
    return this.service.analisis(cid);
  }

  /** Portería del guardia: la de su turno o, si no, la que el administrador le asignó. */
  @Get('mi-porteria')
  @Roles(RolUsuario.GUARDIA)
  miPorteria(@Request() req, @CondominioId() cid: number) {
    return this.service.miPorteria(req.user?.id_guardia ?? null, cid);
  }

  @Post('porterias')
  @Roles(RolUsuario.ADMINISTRADOR)
  crear(@Body() dto: PorteriaDto, @CondominioId() cid: number) {
    return this.service.guardarPorteria(cid, dto);
  }

  @Put('porterias/:id')
  @Roles(RolUsuario.ADMINISTRADOR)
  editar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PorteriaDto,
    @CondominioId() cid: number,
  ) {
    return this.service.guardarPorteria(cid, dto, id);
  }

  @Get('ocupados')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  ocupados(@CondominioId() cid: number) {
    return this.service.ocupados(cid);
  }

  @Get('en-turno')
  @Roles(RolUsuario.GUARDIA)
  enTurno(@Request() req, @CondominioId() cid: number) {
    return this.service.enTurno(req.user?.id_guardia ?? null, cid);
  }

  @Get('ubicaciones')
  @Roles(RolUsuario.GUARDIA)
  ubicaciones(@Request() req, @CondominioId() cid: number) {
    return this.service.visibles(req.user?.id_guardia ?? null, cid);
  }

  @Post('ubicaciones')
  @Roles(RolUsuario.GUARDIA)
  compartir(
    @Body() dto: UbicacionDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.compartir(dto, req.user?.id_guardia ?? null, cid);
  }

  @Delete('ubicaciones/seguimiento')
  @Roles(RolUsuario.GUARDIA)
  detener(@Request() req, @CondominioId() cid: number) {
    return this.service.detenerSeguimiento(req.user?.id_guardia ?? null, cid);
  }
}
