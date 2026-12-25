import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Put,
  Delete,
  Patch,
  UseGuards,
  ParseIntPipe,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { RegistrosIngresosService } from './registros-ingreso.service';
import { CreateRegistroIngresoDto } from './dto/create-registro_ingreso.dto';
import { UpdateRegistroIngresoDto } from './dto/update-registro-ingreso.dto';
import { AgregarAcompananteDto } from './dto/agregar-acompanante.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { RegistroIngreso } from './entities/registro-ingreso.entity';
import { Request } from '@nestjs/common';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
@ApiTags('Registros de Ingreso')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('registros-ingresos')
export class RegistrosIngresosController {
  constructor(private readonly service: RegistrosIngresosService) {}

  // GET - Listar registros
  @Get()
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Listar todos los registros de ingreso' })
  @ApiResponse({
    status: 200,
    description: 'Listado de registros obtenido correctamente.',
    type: [RegistroIngreso],
  })
  async findAll(
    @CondominioId() cid: number,
    @Request() req,
    @Query('limite') limite?: string,
  ) {
    await this.service.exigirTurnoParaConsultar(req.user, cid);
    // ?limite=500 devuelve solo los ingresos más recientes; sin el parámetro, todos.
    const n = Number(limite);
    return await this.service.findAll(
      cid,
      Number.isInteger(n) && n > 0 ? Math.min(n, 2000) : undefined,
    );
  }
  @Get('deliveries-largos')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener delivery con exceso de tiempo' })
  async deliveriesLargos(@CondominioId() cid: number, @Request() req) {
    await this.service.exigirTurnoSiEsGuardia(req.user, cid);
    return this.service.obtenerDeliveriesLargos(cid);
  }

  // GET - Listar todas las visitas registradas (para administrador o analítica)
  @Get('todas')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Listar todas las visitas registradas (modo completo)',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado completo de todas las visitas registradas.',
    type: [RegistroIngreso],
  })
  async listarTodas(@CondominioId() cid: number) {
    return await this.service.listarTodasVisitas(cid);
  }
  // GET - Obtener registro por ID
  @Get(':id')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener un registro de ingreso por ID' })
  @ApiParam({ name: 'id', example: 1 })
  @ApiResponse({
    status: 200,
    description: 'Registro encontrado exitosamente.',
    type: RegistroIngreso,
  })
  @ApiResponse({ status: 404, description: 'Registro no encontrado.' })
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ) {
    return await this.service.findOne(id, cid);
  }

  // POST - Crear registro
  @Post()
  @Roles(RolUsuario.GUARDIA)
  async create(
    @Body() dto: CreateRegistroIngresoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // El guardia sale siempre del token: nunca del cuerpo de la petición.
    return await this.service.create(dto, req.user?.id_guardia ?? null, cid);
  }

  // POST - Sumar a una persona que llegó en el mismo vehículo de un ingreso ya registrado
  @Post(':id/acompanantes')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Agregar un acompañante (nombre y RUT opcional) a un ingreso',
    description:
      'Queda ligado al registro principal y a la patente del vehículo. Solo mientras el vehículo no registre salida.',
  })
  @ApiParam({ name: 'id', example: 1 })
  @ApiBody({ type: AgregarAcompananteDto })
  async agregarAcompanante(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AgregarAcompananteDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    const { clave_envio, ...persona } = dto;
    const [registro] = await this.service.agregarAcompanantes(
      id,
      [persona],
      req.user?.id_guardia ?? null,
      cid,
      clave_envio,
    );
    return registro;
  }

  // PUT - Actualizar registro existente
  @Put(':id')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Actualizar un registro de ingreso existente' })
  @ApiParam({ name: 'id', example: 1 })
  @ApiBody({ type: UpdateRegistroIngresoDto })
  @ApiResponse({
    status: 200,
    description: 'Registro actualizado exitosamente.',
  })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRegistroIngresoDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // Sin turno en curso no se corrige ningún registro.
    await this.service.exigirTurnoActivo(req.user?.id_guardia, cid);
    return await this.service.update(id, dto, cid);
  }

  // PATCH - Registrar salida
  @Patch(':id/salida')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Registrar salida (marca la hora actual como salida)',
  })
  @ApiParam({ name: 'id', example: 1 })
  @ApiResponse({
    status: 200,
    description: 'Salida registrada correctamente.',
  })
  async registrarSalida(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return await this.service.registrarSalida(
      id,
      cid,
      req.user?.id_guardia ?? null,
    );
  }

  // DELETE - Eliminar registro (solo si aplica)
  @Delete(':id')
  // El historial de accesos no lo borra quien lo registra.
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Eliminar un registro de ingreso',
    description:
      'Elimina completamente un registro (solo si es permitido por políticas del sistema).',
  })
  @ApiResponse({
    status: 204,
    description: 'Registro eliminado correctamente.',
  })
  @ApiResponse({ status: 404, description: 'Registro no encontrado.' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ): Promise<void> {
    await this.service.remove(id, cid);
  }
  @Patch(':id/alerta-leida')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  async marcarAlertaLeida(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ) {
    return this.service.marcarAlertaLeida(id, cid);
  }
}
