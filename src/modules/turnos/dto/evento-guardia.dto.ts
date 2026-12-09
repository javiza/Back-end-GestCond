import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class EventoGuardiaDto {
  @ApiProperty({
    enum: ['llegada', 'salida', 'ausencia'],
    description:
      'llegada: se suma al turno (puede ser tardía); salida: se retira antes del cierre; ausencia: no asistió.',
  })
  @IsIn(['llegada', 'salida', 'ausencia'], {
    message: 'El tipo debe ser llegada, salida o ausencia.',
  })
  tipo: 'llegada' | 'salida' | 'ausencia';

  @ApiProperty({
    example: 3,
    description: 'Guardia al que se refiere el cambio.',
  })
  @IsInt({ message: 'Debe indicar el guardia.' })
  id_guardia: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Compañero presente en el turno que responde por el cambio. Si el que se va es el guardia a cargo, será el nuevo encargado.',
  })
  @IsOptional()
  @IsInt({ message: 'El responsable debe ser un guardia válido.' })
  id_responsable?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Obligatorio cuando se retira el guardia a cargo: quien queda a cargo del turno.',
  })
  @IsOptional()
  @IsInt()
  id_nuevo_encargado?: number;

  @ApiProperty({ example: 'Cita médica avisada a la administración.' })
  @IsString({ message: 'El motivo debe ser texto.' })
  @IsNotEmpty({ message: 'Debe indicar el motivo.' })
  @MinLength(5, { message: 'Explica el motivo con al menos 5 caracteres.' })
  @MaxLength(300, { message: 'El motivo no debe superar los 300 caracteres.' })
  motivo: string;

  @ApiPropertyOptional({
    example: '2026-12-05T14:30',
    description:
      'Solo administrador: hora real del evento si se anota con retraso. Queda marcado como corregido.',
  })
  @IsOptional()
  @IsDateString({}, { message: 'La hora indicada no es válida.' })
  fecha_hora_evento?: string;
}
