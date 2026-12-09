import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrabajosService } from './trabajos.service';
import { TrabajosController } from './trabajos.controller';
import { TrabajosWhatsappService } from './trabajos-whatsapp.service';
import { Trabajo } from './entities/trabajo.entity';
import { PersonalInterno } from '../personal-interno/entities/personal-interno.entity';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Trabajo, PersonalInterno]),
    ComunicacionesModule,
  ],
  controllers: [TrabajosController],
  providers: [TrabajosService, TrabajosWhatsappService],
  exports: [TrabajosService, TrabajosWhatsappService],
})
export class TrabajosModule {}
