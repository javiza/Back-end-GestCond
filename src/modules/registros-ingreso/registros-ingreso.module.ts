import { AuthModule } from '../auth/auth.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RegistroIngreso } from './registro-ingreso.entity';
import { Guardia } from '../guardias/guardia.entity'; 
import { RegistrosIngresosService } from './registros-ingreso.service';
import { RegistrosIngresosController } from './registros-ingreso.controller';
import { RegistrosConsumer } from './registros-consumer';
import { Turno } from '../turnos/turno.entity';
import { RegistrosGateway } from './registros.gateway';
@Module({
  imports: [TypeOrmModule.forFeature([RegistroIngreso, Guardia, Turno]), AuthModule],
  controllers: [RegistrosIngresosController],
  providers: [RegistrosIngresosService, RegistrosConsumer, RegistrosGateway],
})
export class RegistrosIngresosModule {}
