import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  ParseIntPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
  Request,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { RondasService } from './ronda.service';
import { CreateRondaDto } from './dto/create-ronda.dto';
import { UpdateRondaDto } from './dto/update-ronda.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Rondas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('rondas')
export class RondasController {
  constructor(private readonly service: RondasService) {}

  @Get()
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  findAll(@CondominioId() cid: number, @Query('id_turno') idTurno?: string) {
    return this.service.findAll(cid, Number(idTurno) || undefined);
  }

  @Get(':id')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Post()
  @Roles(RolUsuario.GUARDIA)
  create(
    @Body() dto: CreateRondaDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.create(dto, cid, req.user?.id_guardia ?? null);
  }

  @Put(':id')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRondaDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // El administrador puede corregir cualquiera; un guardia, solo las que le corresponden.
    const idGuardia =
      req.user?.rol === RolUsuario.GUARDIA ? (req.user.id_guardia ?? 0) : null;
    return this.service.update(id, dto, cid, idGuardia);
  }

  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.remove(id, cid);
  }
}
