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
  BadRequestException,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiConsumes,
} from '@nestjs/swagger';
import { CasasService } from './casas.service';
import {
  CasasImportService,
  MAX_FILAS_IMPORTACION,
} from './casas-import.service';
import { CreateCasaDto } from './dto/create-casa.dto';
import { UpdateCasaDto } from './dto/update-casa.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Casas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('casas')
export class CasasController {
  constructor(
    private readonly service: CasasService,
    private readonly importService: CasasImportService,
  ) {}

  @Get('importar/plantilla')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary: 'Descargar la plantilla Excel para cargar casas y dueños',
  })
  async plantilla(@CondominioId() condominioId: number) {
    const buffer = await this.importService.generarPlantilla(condominioId);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="plantilla-casas-duenos.xlsx"',
    });
  }

  @Post('importar')
  @Roles(RolUsuario.ADMINISTRADOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cargar casas y sus dueños desde un Excel. Cada persona queda como dueño y con acceso de locatario.',
    description: `Máximo ${MAX_FILAS_IMPORTACION} filas. Las filas con error se informan y el resto se carga.`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024, files: 1 },
      fileFilter: (_req, file, cb) => {
        const esXlsx =
          file.originalname.toLowerCase().endsWith('.xlsx') &&
          file.mimetype ===
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        cb(
          esXlsx
            ? null
            : new BadRequestException('Solo se aceptan archivos Excel .xlsx.'),
          esXlsx,
        );
      },
    }),
  )
  importar(
    @UploadedFile() file: Express.Multer.File,
    @CondominioId() cid: number,
  ) {
    if (!file)
      throw new BadRequestException('Adjunta un archivo Excel (.xlsx).');
    return this.importService.importar(file.buffer, cid);
  }

  @Get()
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Listar todas las casas registradas' })
  @ApiResponse({
    status: 200,
    description: 'Listado de casas obtenido correctamente.',
  })
  findAll(@CondominioId() cid: number) {
    return this.service.findAll(cid);
  }

  @Get(':id')
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.GUARDIA)
  @ApiOperation({ summary: 'Obtener detalles de una casa específica' })
  @ApiParam({ name: 'id', example: 1, description: 'ID numérico de la casa' })
  @ApiResponse({ status: 200, description: 'Casa encontrada correctamente.' })
  @ApiResponse({ status: 404, description: 'Casa no encontrada.' })
  findOne(@Param('id', ParseIntPipe) id: number, @CondominioId() cid: number) {
    return this.service.findOne(id, cid);
  }

  @Post()
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Registrar una nueva casa' })
  @ApiBody({ type: CreateCasaDto })
  @ApiResponse({ status: 201, description: 'Casa creada exitosamente.' })
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateCasaDto, @CondominioId() cid: number) {
    return this.service.create(dto, cid);
  }

  @Put(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Actualizar los datos de una casa existente' })
  @ApiParam({ name: 'id', example: 1 })
  @ApiBody({ type: UpdateCasaDto })
  @ApiResponse({ status: 200, description: 'Casa actualizada correctamente.' })
  @ApiResponse({ status: 404, description: 'Casa no encontrada.' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCasaDto,
    @CondominioId() cid: number,
  ) {
    return this.service.update(id, dto, cid);
  }

  @Delete(':id')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Eliminar una casa del registro (acción solo para administradores)',
  })
  @ApiParam({ name: 'id', example: 1 })
  @ApiResponse({ status: 204, description: 'Casa eliminada correctamente.' })
  @ApiResponse({ status: 404, description: 'Casa no encontrada.' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CondominioId() cid: number,
  ): Promise<void> {
    await this.service.remove(id, cid);
  }
}
