import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  UseGuards,
  ParseIntPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { TrabajosService } from './trabajos.service';
import { CreateTrabajoDto } from './dto/create-trabajo.dto';
import { UpdateTrabajoDto } from './dto/update-trabajo.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Trabajos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('trabajos')
export class TrabajosController {
  constructor(private readonly service: TrabajosService) {}

  @Post()
  @Roles(RolUsuario.ADMINISTRADOR)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar nuevo trabajo de personal interno' })
  create(@Body() dto: CreateTrabajoDto, @CondominioId() cid: number) {
    return this.service.create(dto, cid);
  }

  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Listar todos los trabajos registrados' })
  @ApiResponse({
    status: 200,
    description: 'Listado de trabajos obtenido correctamente.',
  })
  findAll(@CondominioId() cid: number) {
    return this.service.findAll(cid);
  }

  @Get(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener detalles de un trabajo específico' })
  @ApiResponse({ status: 200, description: 'Trabajo encontrado.' })
  @ApiResponse({ status: 404, description: 'Trabajo no encontrado.' })
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Put(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Actualizar información de un trabajo' })
  @ApiResponse({
    status: 200,
    description: 'Trabajo actualizado exitosamente.',
  })
  @ApiResponse({ status: 404, description: 'Trabajo no encontrado.' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTrabajoDto,
    @CondominioId() cid: number,
  ) {
    return this.service.update(id, dto, cid);
  }

  @Post(':id/reenviar')
  @Roles(RolUsuario.ADMINISTRADOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reenviar el aviso de WhatsApp al trabajador' })
  reenviar(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.reenviar(id, cid);
  }

  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Eliminar un trabajo registrado' })
  @ApiResponse({ status: 200, description: 'Trabajo eliminado correctamente.' })
  @ApiResponse({ status: 404, description: 'Trabajo no encontrado.' })
  remove(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.remove(id, cid);
  }
}
