import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

import {
  IsRutChileno,
  IsRutChilenoOpcional,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
/**
 * Lo único que el dueño de una casa puede cargar de un residente. A propósito NO incluye casa,
 * es_dueno, activo ni usuario: la casa sale de su sesión y el residente nunca será dueño ni
 * tendrá acceso a la app desde aquí.
 */
export class CrearResidenteMiCasaDto {
  @ApiProperty({ example: 'Juan Pérez' })
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @IsString({ message: 'El nombre debe ser una cadena de texto' })
  @Length(3, 100, { message: 'El nombre debe tener entre 3 y 100 caracteres' })
  nombre!: string;

  @ApiProperty({ example: '12345678-5' })
  @IsNotEmpty({ message: 'El RUT es obligatorio' })
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo: 12345678-5' })
  rut!: string;

  @ApiProperty({ example: 'juan.perez@correo.cl' })
  @IsNotEmpty({ message: 'El email es obligatorio' })
  @IsEmail({}, { message: 'El formato del correo no es válido' })
  email!: string;

  @ApiPropertyOptional({ example: '+56 9 9876 5432' })
  @IsOptional()
  @IsString({ message: 'El teléfono debe ser una cadena de texto' })
  @Length(6, 20, { message: 'El teléfono debe tener entre 6 y 20 caracteres' })
  telefono?: string;
}

export class ActualizarResidenteMiCasaDto {
  @ApiPropertyOptional({ example: 'Juan Pérez' })
  @IsOptional()
  @IsString({ message: 'El nombre debe ser una cadena de texto' })
  @Length(3, 100, { message: 'El nombre debe tener entre 3 y 100 caracteres' })
  nombre?: string;

  @ApiPropertyOptional({ example: '12345678-5' })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo: 12345678-5' })
  rut?: string;

  @ApiPropertyOptional({ example: 'juan.perez@correo.cl' })
  @IsOptional()
  @IsEmail({}, { message: 'El formato del correo no es válido' })
  email?: string;

  /** null o vacío borra el teléfono. */
  @ApiPropertyOptional({ example: '+56 9 9876 5432', nullable: true })
  @IsOptional()
  @Matches(/^(.{6,20})?$/, {
    message: 'El teléfono debe tener entre 6 y 20 caracteres',
  })
  telefono?: string | null;
}

/** Familiar que el dueño carga en su casa. Si no indica residente, queda asociado a él mismo. */
export class CrearFamiliarMiCasaDto {
  @ApiProperty({ example: 'María Pérez' })
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @IsString({ message: 'El nombre debe ser una cadena de texto' })
  @Length(3, 100, { message: 'El nombre debe tener entre 3 y 100 caracteres' })
  nombre!: string;

  @ApiPropertyOptional({ example: '12345678-5' })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo: 12345678-5' })
  rut?: string;

  @ApiPropertyOptional({ example: 'Hija' })
  @IsOptional()
  @IsString()
  @Length(2, 50, {
    message: 'El parentesco debe tener entre 2 y 50 caracteres',
  })
  parentesco?: string;

  @ApiPropertyOptional({ example: '+56 9 9876 5432' })
  @IsOptional()
  @IsString()
  @Length(6, 20, { message: 'El teléfono debe tener entre 6 y 20 caracteres' })
  telefono?: string;

  @ApiPropertyOptional({ example: 'maria@correo.cl' })
  @IsOptional()
  @IsEmail({}, { message: 'El formato del correo no es válido' })
  email?: string;

  @ApiPropertyOptional({ description: 'Residente de la casa al que se asocia' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_residente?: number;
}

/** En edición, null o vacío borra RUT, parentesco, teléfono y correo. */
export class ActualizarFamiliarMiCasaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 100, { message: 'El nombre debe tener entre 3 y 100 caracteres' })
  nombre?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @NormalizarRut()
  @IsRutChilenoOpcional({ message: 'RUT inválido. Ejemplo: 12345678-5' })
  rut?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^(.{2,50})?$/, {
    message: 'El parentesco debe tener entre 2 y 50 caracteres',
  })
  parentesco?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^(.{6,20})?$/, {
    message: 'El teléfono debe tener entre 6 y 20 caracteres',
  })
  telefono?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^([^\s@]+@[^\s@]+\.[^\s@]+)?$/, {
    message: 'El formato del correo no es válido',
  })
  email?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  id_residente?: number;
}

/** Vehículo de la casa. La casa sale de la sesión del dueño; el dueño del vehículo es de la casa. */
export class CrearVehiculoMiCasaDto {
  @ApiProperty({ example: 'ABCD12' })
  @IsNotEmpty({ message: 'La patente es obligatoria' })
  @IsString()
  @Length(5, 10, { message: 'La patente debe tener entre 5 y 10 caracteres' })
  patente!: string;

  @ApiProperty({ example: 'auto' })
  @IsNotEmpty({ message: 'El tipo de vehículo es obligatorio' })
  @IsString()
  @Length(2, 20)
  tipo_vehiculo!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  marca?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  modelo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  color?: string;

  @ApiProperty({ enum: ['residente', 'familiar'] })
  @IsIn(['residente', 'familiar'], {
    message: 'Indica si el vehículo es de un residente o un familiar',
  })
  dueno_tipo!: 'residente' | 'familiar';

  @ApiProperty()
  @IsInt({ message: 'Indica a nombre de quién está el vehículo' })
  @Min(1)
  dueno_id!: number;
}

export class ActualizarVehiculoMiCasaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(5, 10, { message: 'La patente debe tener entre 5 y 10 caracteres' })
  patente?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(2, 20)
  tipo_vehiculo?: string;

  /** null o vacío borra el dato. */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @MaxLength(50)
  marca?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @MaxLength(50)
  modelo?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @MaxLength(30)
  color?: string | null;

  @ApiPropertyOptional({ enum: ['residente', 'familiar'] })
  @IsOptional()
  @IsIn(['residente', 'familiar'])
  dueno_tipo?: 'residente' | 'familiar';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  dueno_id?: number;
}
