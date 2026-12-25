import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  IsUUID,
} from 'class-validator';
import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
//DTO para validar un código QR escaneado por el guardia.
export class ValidarQRDto {
  @ApiProperty({
    example: 'QR-ABCD1234',
    description: 'Código QR escaneado o leído por el guardia.',
  })
  @IsString({ message: 'El código QR debe ser texto.' })
  @IsNotEmpty({ message: 'El código QR es obligatorio.' })
  codigo_qr: string;

  @ApiProperty({
    example: 'delivery',
    enum: ['visita', 'delivery', 'trabajador'],
    description: 'Tipo de visita correspondiente al código QR.',
  })
  @IsOptional()
  @IsIn(['visita', 'delivery', 'trabajador'], {
    message: 'El tipo de visita debe ser "visita", "delivery" o "trabajador".',
  })
  tipo_visita?: 'visita' | 'delivery' | 'trabajador';

  @ApiProperty({
    example: 'Juan Pérez',
    description: 'Nombre del visitante, delivery o trabajador autorizado.',
  })
  @IsOptional()
  @IsString({ message: 'El nombre debe ser texto.' })
  nombre?: string;

  @ApiProperty({
    example: '12345678-5',
    required: false,
    description: 'RUT chileno válido, formato 12345678-5.',
  })
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ejemplo: 12345678-5.' })
  rut?: string;

  @ApiProperty({
    example: 'AA-BB-11',
    required: false,
    description: 'Patente del vehículo (si aplica).',
  })
  @IsOptional()
  @IsString({ message: 'La patente debe ser texto.' })
  patente?: string;

  @ApiProperty({
    example: 'auto',
    required: false,
    enum: ['auto', 'moto'],
    description: 'Tipo de vehículo asociado (si aplica).',
  })
  @IsOptional()
  @IsIn(['auto', 'moto'], {
    message: 'El tipo de vehículo debe ser "auto" o "moto".',
  })
  tipo_vehiculo?: 'auto' | 'moto';

  @ApiProperty({
    example: 5,
    description: 'ID del guardia que escanea o valida el QR.',
  })
  @IsOptional()
  @IsInt({ message: 'El id_guardia debe ser un número entero.' })
  id_guardia?: number;

  /** UUID de este intento de ingreso: repetirlo no lo registra dos veces. */
  @IsOptional()
  @IsUUID()
  clave_envio?: string;
}

export class LlegadaDto {
  @IsOptional()
  @IsUUID()
  clave_envio?: string;
}

/** Consulta de un QR sin usarlo (paso previo a confirmar el ingreso). */
export class ConsultarQrDto {
  @ApiProperty({ example: 'QR-ABCD1234' })
  @IsString({ message: 'El código QR debe ser texto.' })
  @IsNotEmpty({ message: 'El código QR es obligatorio.' })
  codigo_qr: string;
}
