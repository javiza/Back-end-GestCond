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
  Request,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { TurnosService } from './turnos.service';
import { RelevoDto } from './dto/relevo.dto';
import { CreateTurnoDto } from './dto/create-turno.dto';
import { CerrarTurnoDto } from './dto/cerrar-turno.dto';
import { UpdateTurnoDto } from './dto/update-turno.dto';
import { ObservacionTurnoDto } from './dto/observacion-turno.dto';
import { EventoGuardiaDto } from './dto/evento-guardia.dto';
import { TurnosAsistenciaService } from './turnos-asistencia.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Turnos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('turnos')
export class TurnosController {
  constructor(
    private readonly service: TurnosService,
    private readonly asistencia: TurnosAsistenciaService,
  ) {}

  // ───────── Asistencia de los guardias del turno ─────────

  @Get(':id/asistencia')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({
    summary:
      'Asistencia del turno: quién llegó, cuándo, quién se retiró y su responsable',
  })
  verAsistencia(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ) {
    return this.asistencia.resumen(id, cid);
  }

  @Post(':id/asistencia')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Registrar una llegada tardía, una salida anticipada o una ausencia',
    description:
      'Queda en un historial que no se puede modificar ni borrar. La hora la fija el servidor y siempre se exige un compañero presente como responsable.',
  })
  registrarAsistencia(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EventoGuardiaDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.asistencia.registrar(id, dto, cid, {
      rol: req.user?.rol === 'guardia' ? 'guardia' : 'administrador',
      usuarioId: req.user?.id ?? null,
      idGuardia: req.user?.id_guardia ?? null,
      nombre: req.user?.nombre ?? req.user?.email ?? null,
    });
  }

  //  Listar todos los turnos
  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Listar todos los turnos registrados' })
  @ApiResponse({
    status: 200,
    description: 'Listado de turnos obtenido con éxito.',
  })
  findAll(@CondominioId() cid: number, @Query('abiertos') abiertos?: string) {
    return this.service.findAll(cid, abiertos === 'true');
  }

  // ───────── Observaciones durante el turno ─────────

  @Get(':id/observaciones')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Listar las observaciones de un turno, con su hora',
  })
  listarObservaciones(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ) {
    return this.service.listarObservaciones(id, cid);
  }

  @Post(':id/observaciones')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Anotar una observación en el turno en curso',
    description:
      'Solo el guardia a cargo, mientras el turno está abierto. La hora la pone el servidor.',
  })
  crearObservacion(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ObservacionTurnoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.crearObservacion(
      id,
      dto,
      cid,
      req.user?.id_guardia ?? null,
    );
  }

  // Las observaciones son un registro de auditoría: no existe ruta para editarlas ni borrarlas,
  // ni siquiera para el administrador. Una corrección se anota como una observación nueva.

  @Put(':id/relevo')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Pasar el cargo de responsable a otro guardia presente',
  })
  relevar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RelevoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.relevar(
      id,
      dto.id_guardia,
      cid,
      req.user?.id_guardia ?? null,
    );
  }

  // Obtener un turno específico
  @Get(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener detalles de un turno específico' })
  @ApiResponse({ status: 200, description: 'Turno encontrado.' })
  @ApiResponse({ status: 404, description: 'Turno no encontrado.' })
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Post()
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Registrar el inicio de un nuevo turno' })
  @ApiResponse({ status: 201, description: 'Turno iniciado exitosamente.' })
  create(
    @Body() dto: CreateTurnoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // Un guardia solo puede iniciar SU turno (id_guardia del token); el admin indica el guardia en el cuerpo.
    return this.service.create(dto, cid, req.user?.id_guardia ?? null);
  }

  //  Registrar término del turno (observación de salida)
  @Put(':id/cerrar')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Registrar la finalización de un turno',
    description:
      'Actualiza el registro del turno con observación de término y fecha de cierre automática.',
  })
  @ApiResponse({ status: 200, description: 'Turno cerrado exitosamente.' })
  @ApiResponse({ status: 404, description: 'Turno no encontrado.' })
  cerrarTurno(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CerrarTurnoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // Un guardia solo cierra su propio turno (id_guardia del token).
    return this.service.cerrarTurno(id, dto, cid, req.user?.id_guardia ?? null);
  }

  // Actualizar turno (uso administrativo)
  @Put(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Actualizar los datos de un turno existente' })
  @ApiResponse({
    status: 200,
    description: 'Turno actualizado exitosamente.',
  })
  @ApiResponse({ status: 404, description: 'Turno no encontrado.' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTurnoDto,
    @CondominioId() cid: number,
  ) {
    return this.service.update(id, dto, cid);
  }

  // Eliminar turno
  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Eliminar un turno existente' })
  @ApiResponse({
    status: 200,
    description: 'Turno eliminado correctamente.',
  })
  remove(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.remove(id, cid);
  }
}
