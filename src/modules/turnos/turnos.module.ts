import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TurnosService } from './turnos.service';
import { TurnosController } from './turnos.controller';
import { Turno } from './entities/turno.entity';
import { TurnoObservacion } from './entities/turno-observacion.entity';
import { TurnoGuardiaEvento } from './entities/turno-guardia-evento.entity';
import { TurnosAsistenciaService } from './turnos-asistencia.service';
import { Porteria } from './entities/porteria.entity';
import { TerrenoController } from './terreno.controller';
import { TerrenoService } from './terreno.service';
import { Guardia } from '../guardias/entities/guardia.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Turno,
      Guardia,
      TurnoObservacion,
      TurnoGuardiaEvento,
      Porteria,
    ]),
  ],
  controllers: [TurnosController, TerrenoController],
  providers: [TurnosService, TurnosAsistenciaService, TerrenoService],
  exports: [TurnosService, TurnosAsistenciaService],
})
export class TurnosModule {}
