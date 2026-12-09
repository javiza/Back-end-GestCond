import { Module } from '@nestjs/common';

import { TypeOrmModule } from '@nestjs/typeorm';

import { Familiar } from './entities/familiare.entity';

import { Residente } from '../residentes/entities/residente.entity';

import { FamiliaresService } from './familiares.service';

import { FamiliaresController } from './familiares.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Familiar, Residente])],

  controllers: [FamiliaresController],

  providers: [FamiliaresService],

  exports: [FamiliaresService],
})
export class FamiliaresModule {}
