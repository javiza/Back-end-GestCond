import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResidentesService } from './residentes.service';
import { ResidentesController } from './residentes.controller';
import { Residente } from './entities/residente.entity';
import { Casa } from '../casas/entities/casa.entity';
import { Usuario } from '../usuarios/entities/usuarios.entity';
import { Familiar } from '../familiares/entities/familiare.entity';
import { Vehiculo } from '../vehiculo/entities/vehiculo.entity';
import { MiCasaController } from './mi-casa.controller';
import { MiCasaService } from './mi-casa.service';

@Module({
  imports: [
    //  Repositorios disponibles para los servicios
    TypeOrmModule.forFeature([Residente, Casa, Usuario, Familiar, Vehiculo]),
  ],
  // MiCasaController va primero para que 'residentes/mi-casa' no caiga en 'residentes/:id'
  controllers: [MiCasaController, ResidentesController],
  providers: [ResidentesService, MiCasaService],
  exports: [ResidentesService], // (opcional) por si se usa en otros módulos
})
export class ResidentesModule {}
