import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { PlataformaService } from './plataforma.service';
import { ActualizarEstadoCondominioDto } from './dto/actualizar-condominio.dto';
import { ActualizarSuscripcionPlataformaDto } from './dto/actualizar-suscripcion.dto';
import { ActualizarPlanDto } from './dto/actualizar-plan.dto';

@ApiTags('Plataforma')
@ApiBearerAuth()
@Controller('plataforma')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.SUPER_ADMIN)
export class PlataformaController {
  constructor(private readonly service: PlataformaService) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Resumen global, condominios y planes de Registeria',
  })
  dashboard() {
    return this.service.dashboard();
  }

  @Patch('condominios/:id/estado')
  @ApiOperation({ summary: 'Activar, suspender o desactivar un condominio' })
  cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarEstadoCondominioDto,
    @Req() req: any,
  ) {
    return this.service.cambiarEstadoCondominio(
      id,
      dto.estado,
      Number(req.user.id),
    );
  }

  @Patch('condominios/:id/suscripcion')
  @ApiOperation({
    summary: 'Cambiar plan o estado comercial de una suscripción',
  })
  actualizarSuscripcion(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarSuscripcionPlataformaDto,
    @Req() req: any,
  ) {
    return this.service.actualizarSuscripcion(id, dto, Number(req.user.id));
  }

  @Patch('planes/:id')
  @ApiOperation({
    summary: 'Actualizar nombre, precio o disponibilidad de un plan',
  })
  actualizarPlan(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarPlanDto,
    @Req() req: any,
  ) {
    return this.service.actualizarPlan(id, dto, Number(req.user.id));
  }
}
