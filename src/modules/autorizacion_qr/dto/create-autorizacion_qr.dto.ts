import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  IsIn,
  IsISO8601,
  ValidateIf,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  Length,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AcompananteDto } from './acompanante.dto';

import {
  IsRutChileno,
  IsRutChilenoOpcional,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
/** Máximo de personas adicionales por código QR (un bus pequeño, por ejemplo). */
export const MAX_ACOMPANANTES_QR = 10;

export const TIPOS_VISITA_QR = ['visita', 'delivery', 'trabajador'] as const;
export const TIPOS_VEHICULO_QR = [
  'auto',
  'camioneta',
  'moto',
  'bicicleta',
  'camion',
  'bus',
  'peatonal',
] as const;

// DTO para crear una nueva autorización mediante QR.
export class CrearAutorizacionDto {
  @ApiProperty({
    example: 'QR-ABCD1234',
    required: false,
    description:
      'Opcional. Si se omite, el servidor genera un código aleatorio (recomendado).',
  })
  @IsOptional()
  @IsString({ message: 'El código QR debe ser una cadena de texto.' })
  @Length(3, 255, {
    message: 'El código QR debe tener entre 3 y 255 caracteres.',
  })
  codigo_qr?: string;

  @ApiProperty({
    example: 'Juan Gómez',
    description: 'Nombre de la persona o visita autorizada.',
  })
  @IsString({ message: 'El nombre de la visita debe ser una cadena de texto.' })
  @IsNotEmpty({ message: 'El campo nombre_visita es obligatorio.' })
  @Length(3, 100, {
    message: 'El nombre de la visita debe tener entre 3 y 100 caracteres.',
  })
  nombre_visita: string;

  @ApiProperty({
    example: 'Delivery PedidosYa',
    required: false,
    description: 'Motivo o contexto de la autorización (opcional).',
  })
  @IsOptional()
  @IsString({ message: 'El motivo debe ser una cadena de texto.' })
  motivo?: string;

  @ApiProperty({
    example: 10,
    required: false,
    description: 'ID del usuario que autoriza el ingreso (opcional).',
  })
  @IsOptional()
  @IsInt({ message: 'El id_usuario debe ser un número entero.' })
  id_usuario?: number;

  @ApiProperty({ example: 'visita', enum: TIPOS_VISITA_QR, required: false })
  @IsOptional()
  @IsIn(TIPOS_VISITA_QR, {
    message: 'El tipo de visita debe ser "visita", "delivery" o "trabajador".',
  })
  tipo_visita?: (typeof TIPOS_VISITA_QR)[number];

  @ApiProperty({ example: '12345678-5', required: false })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo válido: 12345678-5.' })
  rut?: string;

  @ApiProperty({ example: 'ABCD12', required: false })
  @IsOptional()
  @IsString({ message: 'La patente debe ser texto.' })
  @MaxLength(10, { message: 'La patente admite hasta 10 caracteres.' })
  patente?: string;

  @ApiProperty({ example: 'auto', enum: TIPOS_VEHICULO_QR, required: false })
  @IsOptional()
  @IsIn(TIPOS_VEHICULO_QR, { message: 'Tipo de vehículo no válido.' })
  tipo_vehiculo?: (typeof TIPOS_VEHICULO_QR)[number];

  @ApiProperty({
    example: 'Casa 23',
    required: false,
    description:
      'Solo lo usa un administrador. Para un locatario el destino sale de su casa.',
  })
  @IsOptional()
  @IsString({ message: 'El destino debe ser texto.' })
  @MaxLength(100, { message: 'El destino admite hasta 100 caracteres.' })
  lugar_destino?: string;

  @ApiProperty({
    type: [AcompananteDto],
    required: false,
    description:
      'Otras personas que llegan junto a la visita principal (mismo vehículo, mismo QR).',
  })
  @IsOptional()
  @IsArray({ message: 'Los acompañantes deben enviarse como una lista.' })
  @ArrayMaxSize(MAX_ACOMPANANTES_QR, {
    message: `Máximo ${MAX_ACOMPANANTES_QR} acompañantes por código QR.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AcompananteDto)
  acompanantes?: AcompananteDto[];

  @ApiProperty({
    example: '2026-12-05T18:00:00.000Z',
    required: false,
    description: 'Inicio del horario de llegada (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'La fecha y hora de llegada no es válida.' })
  llegada_desde?: string;

  @ApiProperty({
    example: '2026-12-05T21:00:00.000Z',
    required: false,
    description:
      'Fin del horario de llegada (ISO 8601). Si se omite, se toman 3 horas desde el inicio.',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'La hora límite de llegada no es válida.' })
  llegada_hasta?: string;
}

/** Visita avisada por teléfono, anotada por el guardia (modo empresa). */
export class CrearVisitaTelefonicaDto {
  @IsString({ message: 'El nombre de la visita debe ser texto.' })
  @Length(3, 100, {
    message: 'El nombre de la visita debe tener entre 3 y 100 caracteres.',
  })
  nombre_visita: string;

  @IsString({ message: 'Indica con quién se coordinó la visita.' })
  @Length(3, 100, { message: 'Indica con quién se coordinó la visita.' })
  coordinado_con: string;

  @IsString({ message: 'El destino debe ser texto.' })
  @Length(2, 100, { message: 'Indica el destino de la visita.' })
  lugar_destino: string;

  @IsISO8601({}, { message: 'La fecha y hora de llegada no es válida.' })
  llegada_desde: string;

  @IsOptional()
  @IsIn(TIPOS_VISITA_QR, { message: 'Tipo de visita no válido.' })
  tipo_visita?: (typeof TIPOS_VISITA_QR)[number];

  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo válido: 12345678-5.' })
  rut?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10, { message: 'La patente admite hasta 10 caracteres.' })
  patente?: string;
}

/** Edición de una autorización que aún no se usa. null o '' borra RUT, motivo, patente y vehículo. */
export class ActualizarAutorizacionDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(3, 100, {
    message: 'El nombre de la visita debe tener entre 3 y 100 caracteres.',
  })
  nombre_visita?: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @NormalizarRut()
  @IsRutChilenoOpcional({
    message: 'RUT inválido. Ejemplo válido: 12345678-5.',
  })
  rut?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  motivo?: string | null;

  @ApiProperty({ required: false, enum: TIPOS_VISITA_QR })
  @IsOptional()
  @IsIn(TIPOS_VISITA_QR, {
    message: 'El tipo de visita debe ser "visita", "delivery" o "trabajador".',
  })
  tipo_visita?: (typeof TIPOS_VISITA_QR)[number];

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(10, { message: 'La patente admite hasta 10 caracteres.' })
  patente?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== '' && v !== null)
  @IsIn(TIPOS_VEHICULO_QR, { message: 'Tipo de vehículo no válido.' })
  tipo_vehiculo?: (typeof TIPOS_VEHICULO_QR)[number] | '' | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601({}, { message: 'La fecha y hora de llegada no es válida.' })
  llegada_desde?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601({}, { message: 'La hora límite de llegada no es válida.' })
  llegada_hasta?: string;
}
