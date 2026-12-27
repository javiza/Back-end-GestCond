import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

//DTO para crear una nueva casa en el sistema del condominio.
export class CreateCasaDto {
  @ApiProperty({
    example: 'Los Lirios 123',
    description:
      'Dirección de la casa: nombre de la calle, avenida o pasaje y el número de la vivienda (no la dirección de la comunidad).',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsNotEmpty({ message: 'La dirección es obligatoria.' })
  @IsString({ message: 'La dirección debe ser una cadena de texto.' })
  @MaxLength(150, {
    message: 'La dirección o número no puede superar los 150 caracteres.',
  })
  direccion: string;
}
