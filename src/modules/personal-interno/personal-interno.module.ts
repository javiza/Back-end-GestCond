import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PersonalInterno } from './entities/personal-interno.entity';
import { PersonalInternoService } from './personal-interno.service';
import { PersonalInternoController } from './personal-interno.controller';
import { EmpresaContratista } from '../empresas-contratistas/entities/empresa-contratista.entity';

@Module({
  imports: [TypeOrmModule.forFeature([PersonalInterno, EmpresaContratista])],
  controllers: [PersonalInternoController],
  providers: [PersonalInternoService],
  exports: [PersonalInternoService],
})
export class PersonalInternoModule {}
