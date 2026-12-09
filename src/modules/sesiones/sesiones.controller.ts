import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SesionesService } from './sesiones.service';
import {
  CambiarEstadoDto,
  CambiarPasswordDto,
  CrearSesionDto,
  TIPOS_SESION,
  TipoSesion,
  VerificarSesionDto,
} from './dto/sesiones.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';

function tipoValido(t: string): TipoSesion {
  if (!(TIPOS_SESION as readonly string[]).includes(t)) {
    throw new BadRequestException('El tipo debe ser locatario o guardia.');
  }
  return t as TipoSesion;
}

@ApiTags('Sesiones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
@Controller('sesiones')
export class SesionesController {
  constructor(private readonly service: SesionesService) {}

  @Post()
  @ApiOperation({
    summary: 'Habilitar la sesión de un locatario o guardia (con contraseña)',
  })
  crear(@Req() req, @Body() dto: CrearSesionDto) {
    return this.service.crear(req.user, dto);
  }

  @Post('verificar')
  @ApiOperation({
    summary: 'Comprobar que el RUT y el correo no pertenecen a otro usuario',
  })
  verificar(@Req() req, @Body() dto: VerificarSesionDto) {
    return this.service.verificar(req.user, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Listar el estado de sesión de locatarios o guardias',
  })
  listar(@Req() req, @Query('tipo') tipo: string) {
    return this.service.listar(req.user, tipoValido(tipo));
  }

  @Patch(':tipo/:id/password')
  @ApiOperation({ summary: 'Cambiar la contraseña de la sesión' })
  password(
    @Req() req,
    @Param('tipo') tipo: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarPasswordDto,
  ) {
    return this.service.cambiarPassword(
      req.user,
      tipoValido(tipo),
      id,
      dto.password,
    );
  }

  @Patch(':tipo/:id/estado')
  @ApiOperation({ summary: 'Activar o desactivar la sesión' })
  estado(
    @Req() req,
    @Param('tipo') tipo: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoDto,
  ) {
    return this.service.cambiarEstado(
      req.user,
      tipoValido(tipo),
      id,
      dto.activo,
    );
  }
}
