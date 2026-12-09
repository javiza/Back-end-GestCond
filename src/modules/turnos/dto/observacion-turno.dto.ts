import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ObservacionTurnoDto {
  @ApiProperty({
    example: 'Se reporta ruido en la torre B, se revisó y sin novedades.',
    description: 'Novedad del turno; se guarda con la hora en que se registra.',
  })
  @IsNotEmpty({ message: 'Debe escribir la observación.' })
  @IsString({ message: 'La observación debe ser texto.' })
  @MaxLength(500, {
    message: 'La observación no debe superar los 500 caracteres.',
  })
  observacion: string;
}
