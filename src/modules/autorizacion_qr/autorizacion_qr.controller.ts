import {
  Controller,
  Post,
  Put,
  Delete,
  Body,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiBody,
} from '@nestjs/swagger';
import { AutorizacionQRService } from './autorizacion_qr.service';
import {
  ActualizarAutorizacionDto,
  CrearAutorizacionDto,
  CrearVisitaTelefonicaDto,
} from './dto/create-autorizacion_qr.dto';
import { ValidarQRDto } from './dto/validar-qr.dto';
import { LlegadaDto } from './dto/validar-qr.dto';
import {
  AcompananteDto,
  ActualizarAcompananteDto,
} from './dto/acompanante.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { Get, Param, ParseIntPipe } from '@nestjs/common';
import { Request } from '@nestjs/common';
import { ConsultarQrDto } from './dto/validar-qr.dto';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Autorización QR')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('autorizacion-qr')
export class AutorizacionQRController {
  constructor(private readonly service: AutorizacionQRService) {}

  @Post()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Crear una nueva autorización QR',
    description:
      'Genera un nuevo código QR asociado a un usuario (opcional). Emite evento Kafka `AUTORIZACION_CREADA`.',
  })
  @ApiBody({ type: CrearAutorizacionDto })
  @ApiResponse({
    status: 201,
    description: 'Autorización creada exitosamente.',
  })
  crear(
    @Body() dto: CrearAutorizacionDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.crear(dto, req.user, cid);
  }

  @Post('telefonica')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Anotar una visita avisada por teléfono (solo modo empresa)',
  })
  programarTelefonica(
    @Body() dto: CrearVisitaTelefonicaDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.programarTelefonica(dto, req.user, cid);
  }

  @Post(':id/llegada')
  @Roles(RolUsuario.GUARDIA)
  @ApiOperation({
    summary:
      'Confirmar la llegada de una visita programada (solo modo empresa)',
  })
  confirmarLlegada(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() cid: number,
    @Body() dto?: LlegadaDto,
  ) {
    return this.service.confirmarLlegada(id, req.user, cid, dto?.clave_envio);
  }

  @Delete('telefonica/:id')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Quitar una visita telefónica que no ha ingresado' })
  quitarTelefonica(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.quitarTelefonica(id, req.user, cid);
  }

  @Post('consultar')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Consultar un código QR sin usarlo',
    description:
      'Devuelve la visita, todas las personas que vienen y si el horario permite ingresar. No registra el ingreso: eso ocurre al confirmar con /validar.',
  })
  consultar(@Body() dto: ConsultarQrDto, @CondominioId() cid: number) {
    return this.service.consultarQR(dto.codigo_qr, cid);
  }

  @Get('programadas-hoy')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Visitas con QR que se esperan hoy',
    description: 'Solo códigos aún sin usar, con su hora prevista de llegada.',
  })
  async programadasHoy(@CondominioId() cid: number, @Request() req) {
    await this.service.exigirTurnoSiEsGuardia(req.user, cid);
    return this.service.programadasHoy(cid);
  }

  @Post('validar')
  @Roles(RolUsuario.GUARDIA, RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Validar o escanear un código QR',
    description:
      'Verifica si un código QR es válido. Si lo es, emite evento Kafka `AUTORIZACION_VALIDADA`; si no, `AUTORIZACION_RECHAZADA`.',
  })
  @ApiBody({ type: ValidarQRDto })
  @ApiResponse({ status: 200, description: 'QR válido, evento emitido.' })
  @ApiResponse({
    status: 404,
    description: 'Código QR inexistente o inválido.',
  })
  validar(
    @Body() dto: ValidarQRDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.validarQR(dto, req.user, cid);
  }

  // Obtener todas las autorizaciones QR (todas las visitas registradas)
  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({
    summary: 'Listar todas las visitas registradas mediante códigos QR',
    description:
      'Devuelve todas las autorizaciones QR creadas en el sistema, incluyendo nombre de visita, motivo, usuario y fecha.',
  })
  @ApiResponse({ status: 200, description: 'Listado obtenido correctamente.' })
  async findAll(@CondominioId() cid: number, @Request() req) {
    await this.service.exigirTurnoSiEsGuardia(req.user, cid);
    return this.service.findAll(cid);
  }
  // Obtener las visitas QR creadas por un usuario específico
  @Get('usuario/:id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Listar visitas registradas por un usuario específico',
    description:
      'Devuelve todas las autorizaciones QR creadas por un usuario (locatario o administrador) determinado.',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado filtrado por usuario obtenido correctamente.',
  })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  findByUsuario(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    // Un locatario solo puede consultar sus propias autorizaciones.
    if (
      req.user?.rol === RolUsuario.LOCATARIO &&
      Number(id) !== Number(req.user.id)
    ) {
      throw new ForbiddenException(
        'No puedes consultar autorizaciones de otro usuario.',
      );
    }
    return this.service.findByUsuario(Number(id), cid);
  }
  @Get('mis-autorizaciones')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Listar autorizaciones creadas por el usuario autenticado',
    description:
      'Devuelve todas las autorizaciones QR registradas por el usuario actual autenticado.',
  })
  @ApiResponse({ status: 200, description: 'Listado obtenido correctamente.' })
  findMine(@Request() req, @CondominioId() cid: number) {
    return this.service.findByUsuario(Number(req.user?.id), cid);
  }

  @Put(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Editar una autorización QR que aún no se ha usado',
    description:
      'Datos de la visita y horario de llegada. Un locatario solo edita las suyas.',
  })
  actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarAutorizacionDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.actualizar(id, dto, req.user, cid);
  }

  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Eliminar una visita programada que no ha ingresado',
    description:
      'Un locatario solo elimina las suyas. Una ya usada por el guardia no se puede eliminar.',
  })
  eliminar(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.eliminar(id, req.user, cid);
  }

  // ── Otras personas que llegan junto a la visita (mismo QR) ──
  @Post(':id/acompanantes')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({
    summary: 'Agregar una visita más a un código QR aún sin usar',
  })
  agregarAcompanante(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AcompananteDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.agregarAcompanante(id, dto, req.user, cid);
  }

  @Put(':id/acompanantes/:idAcompanante')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'Editar una visita agregada a un código QR' })
  actualizarAcompanante(
    @Param('id', ParseIntPipe) id: number,
    @Param('idAcompanante', ParseIntPipe) idAcompanante: number,
    @Body() dto: ActualizarAcompananteDto,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.actualizarAcompanante(
      id,
      idAcompanante,
      dto,
      req.user,
      cid,
    );
  }

  @Delete(':id/acompanantes/:idAcompanante')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.LOCATARIO)
  @ApiOperation({ summary: 'Quitar una visita de un código QR aún sin usar' })
  quitarAcompanante(
    @Param('id', ParseIntPipe) id: number,
    @Param('idAcompanante', ParseIntPipe) idAcompanante: number,
    @Request() req,
    @CondominioId() cid: number,
  ) {
    return this.service.quitarAcompanante(id, idAcompanante, req.user, cid);
  }
}
