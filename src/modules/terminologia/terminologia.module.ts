import { Module } from '@nestjs/common';
import { TerminologiaController } from './terminologia.controller';
import { TerminologiaService } from './terminologia.service';

/** Nombre con que cada condominio llama a sus unidades: casas, habitaciones o departamentos. */
@Module({
  controllers: [TerminologiaController],
  providers: [TerminologiaService],
})
export class TerminologiaModule {}
