import { Module } from '@nestjs/common';
import { TerminologiaController } from './terminologia.controller';
import { TerminologiaService } from './terminologia.service';

/** Nombre con que cada condominio llama a sus unidades: casas, departamentos o destinos de una empresa. */
@Module({
  controllers: [TerminologiaController],
  providers: [TerminologiaService],
})
export class TerminologiaModule {}
