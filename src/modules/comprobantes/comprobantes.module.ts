import { Module } from '@nestjs/common';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';
import {
  ComprobantesController,
  FacturacionController,
} from './comprobantes.controller';
import { ComprobantesService } from './comprobantes.service';

@Module({
  imports: [ComunicacionesModule],
  controllers: [FacturacionController, ComprobantesController],
  providers: [ComprobantesService],
})
export class ComprobantesModule {}
