import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RegistroIngresosAdminService } from './registro-ingresos-admin.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RegistroIngreso } from '../registros-ingreso/entities/registro-ingreso.entity';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Registros de Ingreso admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('registro-ingresos-admin')
export class RegistroIngresosAdminController {
  constructor(private readonly service: RegistroIngresosAdminService) {}

  @Get('todas')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Listar todas las visitas registradas (modo completo)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Listado completo de las visitas registradas en el condominio.',
    type: [RegistroIngreso],
  })
  async listarTodas(@CondominioId() cid: number) {
    return await this.service.listarTodasVisitas(cid);
  }
}
