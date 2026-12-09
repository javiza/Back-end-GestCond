import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export const LIMITES_MIS_INGRESOS = [5, 10] as const;

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export class MisIngresosDto {
  @ApiPropertyOptional({ enum: LIMITES_MIS_INGRESOS, default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsIn(LIMITES_MIS_INGRESOS, {
    message: 'Solo se pueden ver 5 o 10 ingresos.',
  })
  limite?: number;

  @ApiPropertyOptional({
    description: 'Nombre, RUT, patente, destino, guardia...',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  texto?: string;

  @ApiPropertyOptional({ example: '2026-11-28', description: 'Día de ingreso' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Fecha inválida (AAAA-MM-DD).' })
  fecha?: string;

  @ApiPropertyOptional({
    example: '08:00',
    description: 'Hora de ingreso desde',
  })
  @IsOptional()
  @Matches(HORA, { message: 'Hora "desde" inválida (HH:MM).' })
  desde?: string;

  @ApiPropertyOptional({
    example: '18:30',
    description: 'Hora de ingreso hasta',
  })
  @IsOptional()
  @Matches(HORA, { message: 'Hora "hasta" inválida (HH:MM).' })
  hasta?: string;

  @ApiPropertyOptional({ enum: ['visita', 'delivery', 'trabajador'] })
  @IsOptional()
  @IsIn(['visita', 'delivery', 'trabajador'])
  tipo_visita?: string;
}
