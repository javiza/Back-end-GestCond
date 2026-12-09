import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Casa } from './entities/casa.entity';
import { CasasService } from './casas.service';
import { CasasImportService } from './casas-import.service';
import { CasasController } from './casas.controller';
import { Residente } from '../residentes/entities/residente.entity';
import { Vehiculo } from '../vehiculo/entities/vehiculo.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Casa, Residente, Vehiculo])],
  controllers: [CasasController],
  providers: [CasasService, CasasImportService],
  exports: [CasasService],
})
export class CasasModule {}
