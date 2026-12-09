import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Delete,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { AuditoriaService } from './auditoria.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Auditoría')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('auditoria')
export class AuditoriaController {
  constructor(private readonly service: AuditoriaService) {}

  @Get()
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Listar todos los registros de auditoría (con filtros opcionales)',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado de auditorías obtenido exitosamente',
  })
  findAll(
    @CondominioId() cid: number,
    @Query('tabla') tabla?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.findAll(cid, { tabla, desde, hasta });
  }

  @Get(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Obtener un registro de auditoría por ID' })
  @ApiResponse({ status: 200, description: 'Registro encontrado' })
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Delete('limpiar/:fecha')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Eliminar registros de auditoría anteriores a una fecha',
  })
  clear(@Param('fecha') fecha: string, @CondominioId() cid: number) {
    return this.service.clearOld(fecha, cid);
  }
}
