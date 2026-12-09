import { AuthModule } from '../auth/auth.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RegistroIngreso } from './entities/registro-ingreso.entity';
import { Guardia } from '../guardias/entities/guardia.entity';
import { RegistrosIngresosService } from './registros-ingreso.service';
import { RegistrosIngresosController } from './registros-ingreso.controller';
import { Turno } from '../turnos/entities/turno.entity';
import { RegistrosGateway } from './registros.gateway';
import { Residente } from '../residentes/entities/residente.entity';
import { MisIngresosController } from './mis-ingresos.controller';
import { MisIngresosService } from './mis-ingresos.service';
@Module({
  imports: [
    TypeOrmModule.forFeature([RegistroIngreso, Guardia, Turno, Residente]),
    AuthModule,
  ],
  // MisIngresosController va primero para que su ruta no caiga en 'registros-ingresos/:id'
  controllers: [MisIngresosController, RegistrosIngresosController],
  providers: [RegistrosIngresosService, RegistrosGateway, MisIngresosService],
  exports: [RegistrosIngresosService],
})
export class RegistrosIngresosModule {}
