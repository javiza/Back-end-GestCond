import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

/** Persona que llega junto a la visita principal (mismo vehículo, mismo código QR). */
export class AcompananteDto {
  @ApiProperty({ example: 'María Gómez', description: 'Nombre de la persona.' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @IsNotEmpty({ message: 'El nombre del acompañante es obligatorio.' })
  @Length(3, 100, {
    message: 'El nombre del acompañante debe tener entre 3 y 100 caracteres.',
  })
  nombre: string;

  @ApiPropertyOptional({ example: '12345678-9' })
  @IsOptional()
  @Matches(/^[0-9]{7,8}-[0-9kK]$/, {
    message: 'RUT del acompañante inválido. Ejemplo válido: 12345678-9.',
  })
  rut?: string;
}

/** Edición: se puede cambiar cualquiera de los dos campos (rut null/'' lo borra). */
export class ActualizarAcompananteDto {
  @ApiPropertyOptional({ example: 'María Gómez' })
  @IsOptional()
  @IsString({ message: 'El nombre debe ser texto.' })
  @Length(3, 100, {
    message: 'El nombre del acompañante debe tener entre 3 y 100 caracteres.',
  })
  nombre?: string;

  @ApiPropertyOptional({ example: '12345678-9', nullable: true })
  @IsOptional()
  @Matches(/^([0-9]{7,8}-[0-9kK])?$/, {
    message: 'RUT del acompañante inválido. Ejemplo válido: 12345678-9.',
  })
  rut?: string | null;
}
