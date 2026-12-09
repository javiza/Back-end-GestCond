import { Module } from '@nestjs/common';
import { RegistroIngresosAdminService } from './registro-ingresos-admin.service';
import { RegistroIngresosAdminController } from './registro-ingresos-admin.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RegistroIngreso } from '../registros-ingreso/entities/registro-ingreso.entity';

@Module({
  imports: [TypeOrmModule.forFeature([RegistroIngreso])],
  controllers: [RegistroIngresosAdminController],
  providers: [RegistroIngresosAdminService],
})
export class RegistroIngresosAdminModule {}
