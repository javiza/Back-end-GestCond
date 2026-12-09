import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  ArrayMaxSize,
} from 'class-validator';

export class CreateTurnoDto {
  @ApiProperty({
    example: 'Inicio del turno sin novedades',
    description: 'Observación escrita por el guardia al iniciar su turno.',
  })
  @IsNotEmpty({ message: 'Debe registrar una observación de inicio.' })
  @IsString({ message: 'La observación de inicio debe ser texto.' })
  observacion_inicio: string;

  @ApiProperty({
    example: 1,
    description:
      'ID del guardia que inicia el turno (asignado automáticamente si está autenticado).',
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'El ID del guardia debe ser un número entero válido.' })
  id_guardia?: number;

  @ApiProperty({
    example: [2, 3],
    description:
      'IDs de otros guardias que acompañan el turno. El guardia a cargo es quien registra todo.',
    required: false,
    type: [Number],
  })
  @IsOptional()
  @IsArray({ message: 'Los guardias de apoyo deben enviarse como lista.' })
  @ArrayMaxSize(10, { message: 'Un turno admite hasta 10 guardias de apoyo.' })
  @IsInt({
    each: true,
    message: 'Cada guardia de apoyo debe ser un ID válido.',
  })
  ids_guardias_apoyo?: number[];

  @IsOptional()
  @IsInt({ message: 'La portería debe ser un ID válido.' })
  id_porteria?: number;
}
