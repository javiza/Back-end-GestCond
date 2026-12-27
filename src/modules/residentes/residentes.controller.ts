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
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { ResidentesService } from './residentes.service';
import { CreateResidenteDto } from './dto/create-residente.dto';
import { UpdateResidenteDto } from './dto/update-residente.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Residentes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('residentes')
export class ResidentesController {
  constructor(private readonly service: ResidentesService) {}

  @Post()
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Registrar un nuevo residente' })
  @ApiResponse({ status: 201, description: 'Residente creado correctamente.' })
  create(@Body() dto: CreateResidenteDto, @CondominioId() cid: number) {
    return this.service.create(dto, cid);
  }

  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Listar todos los residentes de la comunidad' })
  @ApiResponse({
    status: 200,
    description: 'Listado de residentes obtenido correctamente.',
  })
  findAll(@CondominioId() cid: number) {
    return this.service.findAll(cid);
  }

  @Get(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener un residente específico por su ID' })
  @ApiResponse({ status: 200, description: 'Residente encontrado.' })
  @ApiResponse({ status: 404, description: 'Residente no encontrado.' })
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Put(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Actualizar los datos de un residente' })
  @ApiResponse({
    status: 200,
    description: 'Residente actualizado correctamente.',
  })
  @ApiResponse({ status: 404, description: 'Residente no encontrado.' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateResidenteDto,
    @CondominioId() cid: number,
  ) {
    return this.service.update(id, dto, cid);
  }

  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Eliminar un residente del registro' })
  @ApiResponse({
    status: 200,
    description: 'Residente eliminado correctamente.',
  })
  @ApiResponse({ status: 404, description: 'Residente no encontrado.' })
  remove(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.remove(id, cid);
  }
}
