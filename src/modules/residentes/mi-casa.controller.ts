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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MiCasaService } from './mi-casa.service';
import {
  ActualizarFamiliarMiCasaDto,
  ActualizarResidenteMiCasaDto,
  ActualizarVehiculoMiCasaDto,
  CrearFamiliarMiCasaDto,
  CrearResidenteMiCasaDto,
  CrearVehiculoMiCasaDto,
} from './dto/residente-mi-casa.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Residentes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('residentes/mi-casa')
export class MiCasaController {
  constructor(private readonly service: MiCasaService) {}

  @Get('permiso')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Indica si el locatario autenticado puede ver a los integrantes',
  })
  permiso(@Request() req, @CondominioId() condominioId: number) {
    return this.service.permiso(Number(req.user.id), condominioId);
  }

  @Get()
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({
    summary:
      'Integrantes de la casa, con sus datos y vehículos (solo para el dueño)',
  })
  obtener(@Request() req, @CondominioId() condominioId: number) {
    return this.service.obtener(Number(req.user.id), condominioId);
  }

  @Post('residentes')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'El dueño registra un residente en su casa',
  })
  crearResidente(
    @Body() dto: CrearResidenteMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.crearResidente(dto, Number(req.user.id), condominioId);
  }

  @Put('residentes/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño edita un residente de su casa' })
  actualizarResidente(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarResidenteMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.actualizarResidente(
      id,
      dto,
      Number(req.user.id),
      condominioId,
    );
  }

  @Delete('residentes/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño elimina un residente de su casa' })
  eliminarResidente(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.eliminarResidente(
      id,
      Number(req.user.id),
      condominioId,
    );
  }

  @Post('familiares')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño registra un familiar en su casa' })
  crearFamiliar(
    @Body() dto: CrearFamiliarMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.crearFamiliar(dto, Number(req.user.id), condominioId);
  }

  @Put('familiares/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño edita un familiar de su casa' })
  actualizarFamiliar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarFamiliarMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.actualizarFamiliar(
      id,
      dto,
      Number(req.user.id),
      condominioId,
    );
  }

  @Delete('familiares/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño elimina un familiar de su casa' })
  eliminarFamiliar(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.eliminarFamiliar(id, Number(req.user.id), condominioId);
  }

  @Post('vehiculos')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño registra un vehículo en su casa' })
  crearVehiculo(
    @Body() dto: CrearVehiculoMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.crearVehiculo(dto, Number(req.user.id), condominioId);
  }

  @Put('vehiculos/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño edita un vehículo de su casa' })
  actualizarVehiculo(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarVehiculoMiCasaDto,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.actualizarVehiculo(
      id,
      dto,
      Number(req.user.id),
      condominioId,
    );
  }

  @Delete('vehiculos/:id')
  @Roles(RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'El dueño elimina un vehículo de su casa' })
  eliminarVehiculo(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() condominioId: number,
  ) {
    return this.service.eliminarVehiculo(id, Number(req.user.id), condominioId);
  }
}
