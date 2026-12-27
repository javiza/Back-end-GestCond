import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { PermitirSinSuscripcion } from '../suscripcion/permitir-sin-suscripcion.decorator';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { TerminologiaService } from './terminologia.service';
import { ActualizarTipoUnidadDto } from './dto/terminologia.dto';

@ApiTags('Terminología')
@ApiBearerAuth()
@Controller('condominio/terminologia')
@UseGuards(JwtAuthGuard, RolesGuard)
@PermitirSinSuscripcion()
export class TerminologiaController {
  constructor(private readonly service: TerminologiaService) {}

  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary:
      'Cómo se llaman las unidades de la comunidad (casas, departamentos o destinos de una empresa)',
  })
  obtener(@CondominioId() condominioId: number) {
    return this.service.obtener(condominioId);
  }

  @Put()
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Elegir o cambiar el tipo de unidad (la primera elección es gratis; luego solo 2 cambios)',
  })
  actualizar(
    @CondominioId() condominioId: number,
    @Body() dto: ActualizarTipoUnidadDto,
  ) {
    return this.service.actualizar(condominioId, dto.tipo);
  }
}
