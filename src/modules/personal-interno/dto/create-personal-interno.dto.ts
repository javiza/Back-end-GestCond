import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsInt,
  IsString,
  MaxLength,
} from 'class-validator';

import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
export class CreatePersonalInternoDto {
  @ApiProperty({
    example: 'Juan Sepúlveda',
    description: 'Nombre completo del trabajador interno',
  })
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @IsString({ message: 'El nombre debe ser texto' })
  @MaxLength(100)
  nombre: string;

  @ApiProperty({ example: '12345678-5', description: 'RUT del trabajador' })
  @IsNotEmpty({ message: 'El RUT es obligatorio' })
  @NormalizarRut()
  @IsRutChileno({ message: 'Formato de RUT inválido. Ej: 12345678-5' })
  rut: string;

  @ApiProperty({
    example: 'Técnico de mantenimiento',
    description: 'Cargo o función del trabajador',
  })
  @IsNotEmpty({ message: 'El cargo es obligatorio' })
  @IsString({ message: 'El cargo debe ser texto' })
  @MaxLength(100)
  cargo: string;

  @ApiProperty({
    example: '+56912345678',
    description:
      'Teléfono WhatsApp del trabajador (para avisarle sus trabajos)',
    required: false,
  })
  @IsOptional()
  @IsString({ message: 'El teléfono debe ser texto' })
  @MaxLength(20)
  telefono?: string;

  @ApiProperty({
    example: 1,
    description: 'ID de la empresa contratista asociada (si aplica)',
    required: false,
  })
  @IsOptional()
  @IsInt({ message: 'El id_empresa_contratista debe ser un número entero' })
  id_empresa_contratista?: number;

  @ApiProperty({
    example: true,
    description: 'Indica si el personal está activo',
    required: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'El campo activo debe ser booleano' })
  activo?: boolean;
}
