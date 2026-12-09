import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const TIPOS_UNIDAD = ['casas', 'habitaciones', 'departamentos'] as const;
export type TipoUnidad = (typeof TIPOS_UNIDAD)[number];

/** Máximo de cambios permitidos después de la elección inicial. */
export const MAX_CAMBIOS_TIPO_UNIDAD = 2;

export class ActualizarTipoUnidadDto {
  @ApiProperty({ enum: TIPOS_UNIDAD, example: 'departamentos' })
  @IsIn(TIPOS_UNIDAD, {
    message: 'El tipo debe ser: casas, habitaciones o departamentos.',
  })
  tipo: TipoUnidad;
}
