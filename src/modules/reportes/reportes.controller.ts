import {
  Controller,
  Get,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ReportesService } from './reportes.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { CondominioId } from '../../common/tenant/condominio-id.decorator';

@ApiTags('Reportes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reportes')
export class ReportesController {
  constructor(private readonly service: ReportesService) {}

  @Get('casas-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Descargar en Excel las casas con sus dueños y vehículos (mismas columnas que la plantilla de carga)',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Búsqueda por nombre, casa o vehículo',
  })
  async casasExcel(@CondominioId() cid: number, @Query('q') q?: string) {
    const buffer = await this.service.generarExcelCasas(cid, q);
    const hoy = new Date().toISOString().slice(0, 10);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="casas-duenos-${hoy}.xlsx"`,
    });
  }

  @Get('excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Descargar en Excel las casas con sus dueños y vehículos, y los registros de ingreso de los guardias',
  })
  @ApiQuery({ name: 'desde', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'hasta', required: false, example: '2026-12-31' })
  async excel(
    @CondominioId() cid: number,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    const buffer = await this.service.generarExcel(cid, desde, hasta);
    const hoy = new Date().toISOString().slice(0, 10);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="reporte-condominio-${hoy}.xlsx"`,
    });
  }

  @Get('residentes-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Excel de residentes según la búsqueda, con los vehículos de su casa y los totales de vehículos',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Búsqueda por nombre, casa o vehículo',
  })
  async residentesExcel(@CondominioId() cid: number, @Query('q') q?: string) {
    return this.archivo(
      await this.service.generarExcelResidentes(cid, q),
      'residentes',
    );
  }

  @Get('vehiculos-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Excel de vehículos según la búsqueda' })
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Búsqueda por patente, propietario, casa, marca…',
  })
  async vehiculosExcel(@CondominioId() cid: number, @Query('q') q?: string) {
    return this.archivo(
      await this.service.generarExcelVehiculos(cid, q),
      'vehiculos',
    );
  }

  @Get('visitas-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({
    summary:
      'Excel de los registros de ingreso de los guardias según la búsqueda',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'desde', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'hasta', required: false, example: '2026-12-31' })
  async visitasExcel(
    @CondominioId() cid: number,
    @Query('q') q?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.archivo(
      await this.service.generarExcelVisitas(cid, q, desde, hasta),
      'registros-ingreso',
    );
  }

  @Get('turnos-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Excel de turnos de guardias según la búsqueda' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'fecha', required: false, example: '2026-01-31' })
  async turnosExcel(
    @CondominioId() cid: number,
    @Query('q') q?: string,
    @Query('fecha') fecha?: string,
  ) {
    return this.archivo(
      await this.service.generarExcelTurnos(cid, q, fecha),
      'turnos',
    );
  }

  @Get('rondas-excel')
  @Roles(RolUsuario.ADMINISTRADOR)
  @ApiOperation({ summary: 'Excel de rondas de guardias según la búsqueda' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'fecha', required: false, example: '2026-01-31' })
  async rondasExcel(
    @CondominioId() cid: number,
    @Query('q') q?: string,
    @Query('fecha') fecha?: string,
  ) {
    return this.archivo(
      await this.service.generarExcelRondas(cid, q, fecha),
      'rondas',
    );
  }

  private archivo(buffer: Buffer, nombre: string) {
    const hoy = new Date().toISOString().slice(0, 10);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${nombre}-${hoy}.xlsx"`,
    });
  }
}
