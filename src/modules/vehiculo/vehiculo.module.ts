import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vehiculo } from './entities/vehiculo.entity';
import { VehiculosService } from './vehiculo.service';
import { VehiculosController } from './vehiculo.controller';
import { Casa } from '../casas/entities/casa.entity';
import { Residente } from '../residentes/entities/residente.entity';
import { Familiar } from '../familiares/entities/familiare.entity';
@Module({
  imports: [TypeOrmModule.forFeature([Vehiculo, Casa, Residente, Familiar])],
  providers: [VehiculosService],
  controllers: [VehiculosController],
  exports: [VehiculosService],
})
export class VehiculosModule {}
