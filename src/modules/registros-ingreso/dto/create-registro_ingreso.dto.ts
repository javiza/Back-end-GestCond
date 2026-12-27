import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsISO8601,
  IsString,
  IsUUID,
  IsIn,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
import { AcompananteDto } from '../../autorizacion_qr/dto/acompanante.dto';
import { MAX_ACOMPANANTES_QR } from '../../autorizacion_qr/dto/create-autorizacion_qr.dto';

export class CreateRegistroIngresoDto {
  @ApiPropertyOptional({
    example: 2,
    description: 'ID de la autorización QR (puede ser nulo si no aplica)',
  })
  @IsOptional()
  id_autorizacion_qr?: number;

  @ApiPropertyOptional({
    example: 'Juan Gómez',
    description: 'Nombre de la persona que ingresa (visitante, delivery, etc.)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'El nombre no puede superar los 100 caracteres.' })
  nombre?: string;

  @ApiPropertyOptional({
    example: '12345678-5',
    description: 'RUT chileno del visitante (formato válido con guion)',
  })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo válido: 12345678-5.' })
  rut?: string;

  @ApiPropertyOptional({
    example: 'ABCD12',
    description: 'Patente del vehículo que ingresa (si aplica)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10, { message: 'La patente no puede superar los 10 caracteres.' })
  patente?: string;

  @ApiPropertyOptional({
    example: 'camioneta',
    description: 'Tipo de vehículo (auto, moto, bicicleta, etc.)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20, {
    message: 'El tipo de vehículo no puede superar los 20 caracteres.',
  })
  tipo_vehiculo?: string;

  @ApiProperty({
    example: 'Administrador Juan Pérez',
    description: 'Persona que autoriza el ingreso',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100, {
    message: 'Quien autoriza no puede superar los 100 caracteres.',
  })
  autorizado_por: string;

  @ApiProperty({
    example: 'Casa 23 - Condominio Los Alerces',
    description: 'Lugar o destino del visitante dentro de la comunidad',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100, {
    message: 'El destino no puede superar los 100 caracteres.',
  })
  lugar_destino: string;

  @ApiProperty({
    example: 'visita',
    enum: ['visita', 'delivery', 'trabajador'],
  })
  @IsNotEmpty()
  @IsIn(['visita', 'delivery', 'trabajador'])
  tipo_visita: 'visita' | 'delivery' | 'trabajador';

  @ApiPropertyOptional({
    example: '2025-10-31T20:30:00Z',
  })
  @IsOptional()
  fecha_hora_ingreso?: Date;

  @IsOptional()
  @IsUUID()
  clave_envio?: string;

  /** Hora real de un ingreso anotado sin conexión (ISO 8601, máximo 24 h atrás). */
  @IsOptional()
  @IsISO8601()
  ingreso_sin_conexion?: string;

  @ApiPropertyOptional({
    type: [AcompananteDto],
    description:
      'Otras personas que entran en el mismo vehículo: solo nombre y RUT (opcional). Quedan ligadas a la patente y al registro principal.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ACOMPANANTES_QR, {
    message: `Máximo ${MAX_ACOMPANANTES_QR} acompañantes por vehículo.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AcompananteDto)
  acompanantes?: AcompananteDto[];
}
