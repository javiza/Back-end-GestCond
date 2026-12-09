import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MisIngresosService } from './mis-ingresos.service';
import { MisIngresosDto } from './dto/mis-ingresos.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Registros de Ingreso')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('registros-ingresos/mis-ingresos')
export class MisIngresosController {
  constructor(private readonly service: MisIngresosService) {}

  @Get()
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({
    summary:
      'Ingresos y salidas visibles para el locatario (dueño: su casa; otros: sus visitas)',
  })
  listar(
    @Request() req,
    @CondominioId() condominioId: number,
    @Query() filtros: MisIngresosDto,
  ) {
    return this.service.listar(Number(req.user.id), condominioId, filtros);
  }
}
