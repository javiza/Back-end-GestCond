import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermitirSinSuscripcion } from '../suscripcion/permitir-sin-suscripcion.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CrearComprobanteDto, DatosFacturacionDto } from './comprobantes.dto';
import { ComprobantesService } from './comprobantes.service';

const descarga = (d: { nombre: string; archivo: Buffer }) =>
  new StreamableFile(d.archivo, {
    type: 'application/pdf',
    disposition: `attachment; filename="${d.nombre}"`,
  });

/** El cliente (administrador): sus datos de facturación y sus documentos. */
@ApiTags('Facturación')
@ApiBearerAuth()
@Controller('facturacion')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.ADMINISTRADOR)
@PermitirSinSuscripcion()
export class FacturacionController {
  constructor(private readonly service: ComprobantesService) {}

  @Get('datos')
  async datos(@CondominioId() cid: number) {
    return { datos: await this.service.datos(cid) };
  }

  @Put('datos')
  guardar(@CondominioId() cid: number, @Body() dto: DatosFacturacionDto) {
    return this.service.guardarDatos(cid, dto);
  }

  @Get('documentos')
  documentos(@CondominioId() cid: number) {
    return this.service.listar(cid);
  }

  @Get('documentos/:id/pdf')
  async pdf(
    @CondominioId() cid: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return descarga(await this.service.pdf(id, cid));
  }
}

/** El super administrador: sube el PDF emitido en el SII y lo envía. */
@ApiTags('Facturación')
@ApiBearerAuth()
@Controller('plataforma/comprobantes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RolUsuario.SUPER_ADMIN)
export class ComprobantesController {
  constructor(private readonly service: ComprobantesService) {}

  @Get()
  listar() {
    return this.service.listar();
  }

  @Get('datos/:clienteId')
  async datos(@Param('clienteId', ParseIntPipe) clienteId: number) {
    return { datos: await this.service.datos(clienteId) };
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    }),
  )
  crear(
    @Body() dto: CrearComprobanteDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.crear(dto, file?.buffer);
  }

  @Post(':id/enviar')
  @HttpCode(200)
  enviar(@Param('id', ParseIntPipe) id: number) {
    return this.service.enviar(id);
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseIntPipe) id: number) {
    return descarga(await this.service.pdf(id));
  }
}
