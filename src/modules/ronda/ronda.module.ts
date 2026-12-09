import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Ronda } from './entities/ronda.entity';
import { RondasService } from './ronda.service';
import { RondasController } from './ronda.controller';
import { Turno } from '../turnos/entities/turno.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Ronda, Turno])],
  controllers: [RondasController],
  providers: [RondasService],
  exports: [RondasService],
})
export class RondasModule {}
