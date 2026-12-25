import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Length } from 'class-validator';

import {
  IsRutChileno,
  IsRutChilenoOpcional,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
/** Persona que llega junto a la visita principal (mismo vehículo, mismo código QR). */
export class AcompananteDto {
  @ApiProperty({ example: 'María Gómez', description: 'Nombre de la persona.' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @IsNotEmpty({ message: 'El nombre del acompañante es obligatorio.' })
  @Length(3, 100, {
    message: 'El nombre del acompañante debe tener entre 3 y 100 caracteres.',
  })
  nombre: string;

  @ApiPropertyOptional({ example: '12345678-5' })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({
    message: 'RUT del acompañante inválido. Ejemplo válido: 12345678-5.',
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

  @ApiPropertyOptional({ example: '12345678-5', nullable: true })
  @IsOptional()
  @NormalizarRut()
  @IsRutChilenoOpcional({
    message: 'RUT del acompañante inválido. Ejemplo válido: 12345678-5.',
  })
  rut?: string | null;
}
