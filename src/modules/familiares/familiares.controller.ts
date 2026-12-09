import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';

import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { FamiliaresService } from './familiares.service';

import { CreateFamiliareDto } from './dto/create-familiare.dto';

import { UpdateFamiliareDto } from './dto/update-familiare.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { RolesGuard } from '../auth/guards/roles.guard';

import { Roles } from '../auth/decorators/roles.decorator';

import { RolUsuario } from '../usuarios/entities/usuarios.entity';

import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Familiares')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
// Por defecto, solo administración y guardias; ningún locatario accede a familiares ajenos.
@Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
@Controller('familiares')
export class FamiliaresController {
  constructor(private readonly service: FamiliaresService) {}

  @Post()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Crear familiar',
  })
  create(
    @Body()
    dto: CreateFamiliareDto,
    @CondominioId()
    condominioId: number,
  ) {
    return this.service.create(dto, condominioId);
  }

  @Get()
  @ApiOperation({
    summary: 'Listar familiares',
  })
  findAll(
    @CondominioId()
    condominioId: number,
  ) {
    return this.service.findAll(condominioId);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIntPipe)
    id: number,

    @CondominioId()
    condominioId: number,
  ) {
    return this.service.findOne(id, condominioId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe)
    id: number,

    @Body()
    dto: UpdateFamiliareDto,

    @CondominioId()
    condominioId: number,
  ) {
    return this.service.update(id, dto, condominioId);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe)
    id: number,

    @CondominioId()
    condominioId: number,
  ) {
    return this.service.remove(id, condominioId);
  }
}
