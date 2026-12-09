import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CreateTrabajoDto } from './create-trabajo.dto';
import { EstadoTrabajo } from '../entities/trabajo.entity';

export class UpdateTrabajoDto extends PartialType(CreateTrabajoDto) {
  @ApiPropertyOptional({
    enum: EstadoTrabajo,
    description: 'Permite al administrador corregir el estado a mano',
  })
  @IsOptional()
  @IsIn(Object.values(EstadoTrabajo), { message: 'Estado inválido.' })
  estado?: EstadoTrabajo;
}
