import {
  IsUUID,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
import { AcompananteDto } from '../../autorizacion_qr/dto/acompanante.dto';
import { MAX_ACOMPANANTES_QR } from '../../autorizacion_qr/dto/create-autorizacion_qr.dto';
export class ContactoEmergenciaDto {
  @IsString() @IsNotEmpty() @MaxLength(100) nombre!: string;
  @Matches(/^\+[1-9][0-9]{7,14}$/, {
    message: 'El teléfono debe estar en formato internacional (+569XXXXXXXX).',
  })
  telefono!: string;
}

/** Todos los campos son opcionales: se modifica solo lo enviado. */
export class UpdateConfigAccesoDto {
  @IsOptional() @IsBoolean() usar_whatsapp?: boolean;
  @IsOptional() @IsBoolean() usar_llamada?: boolean;
  @IsOptional() @IsInt() @Min(15) @Max(3600) espera_whatsapp_seg?: number;
  @IsOptional() @IsInt() @Min(15) @Max(3600) espera_llamada_seg?: number;
  @IsOptional() @IsBoolean() usa_segundo_responsable?: boolean;
  @IsOptional()
  @IsIn(['DENEGAR', 'ESCALAR_ADMIN', 'EXCEPCION_GUARDIA'])
  accion_sin_respuesta?: 'DENEGAR' | 'ESCALAR_ADMIN' | 'EXCEPCION_GUARDIA';
  @IsOptional()
  @IsIn(['DENEGAR', 'DENEGAR_NOTIFICAR_ADMIN'])
  tratamiento_rechazo?: 'DENEGAR' | 'DENEGAR_NOTIFICAR_ADMIN';
  @IsOptional() @IsBoolean() exigir_autorizacion_previa?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(['visita', 'delivery', 'trabajador'], { each: true })
  tipos_exigidos?: string[];
  @IsOptional() @IsBoolean() emergencia_habilitada?: boolean;
  @IsOptional() @IsBoolean() emergencia_ingreso_inmediato?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) emergencia_instrucciones?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ContactoEmergenciaDto)
  emergencia_contactos?: ContactoEmergenciaDto[];
  @IsOptional() @IsString() @MaxLength(2000) instrucciones_guardia?: string;
  /** Motivo del cambio (queda en la auditoría). */
  @IsString() @MinLength(5) @MaxLength(300) motivo_cambio!: string;
}

export class UpsertContactoDto {
  @IsInt() @Min(1) id_casa!: number;
  @IsOptional() @IsInt() @Min(1) id_residente?: number;
  @IsString() @IsNotEmpty() @MaxLength(100) nombre!: string;
  @Matches(/^(\+[1-9][0-9]{7,14}|9[0-9]{8}|56[0-9]{9})$/, {
    message: 'Teléfono inválido. Ejemplo: +56912345678',
  })
  telefono!: string;
  @IsIn(['PRINCIPAL', 'SEGUNDO']) rol!: 'PRINCIPAL' | 'SEGUNDO';
}

export class CrearSolicitudDto {
  @IsInt() @Min(1) id_casa!: number;
  @IsIn(['visita', 'delivery', 'trabajador']) tipo_visita!:
    | 'visita'
    | 'delivery'
    | 'trabajador';
  @IsOptional() @IsString() @MaxLength(100) nombre_visita?: string;
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ej: 12345678-5' })
  rut?: string;
  @IsOptional() @IsString() @MaxLength(10) patente?: string;
  @IsOptional() @IsString() @MaxLength(20) tipo_vehiculo?: string;
  /** QR de autorización anticipada ya emitido por el residente (código). */
  @IsOptional() @IsString() @MaxLength(255) codigo_qr?: string;
  @IsOptional() @IsBoolean() es_emergencia?: boolean;
  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  motivo_emergencia?: string;
}

export class RegistrarLlamadaDto {
  @IsIn(['PRINCIPAL', 'SEGUNDO']) contacto!: 'PRINCIPAL' | 'SEGUNDO';
  @IsIn(['AUTORIZO', 'RECHAZO', 'NO_CONTESTO', 'NUMERO_INVALIDO'])
  resultado!: 'AUTORIZO' | 'RECHAZO' | 'NO_CONTESTO' | 'NUMERO_INVALIDO';
  @IsOptional() @IsString() @MaxLength(300) observacion?: string;
}

export class MotivoDto {
  @IsString() @MinLength(10) @MaxLength(500) motivo!: string;
}

export class DecisionAdminDto {
  @IsIn(['AUTORIZAR', 'DENEGAR']) decision!: 'AUTORIZAR' | 'DENEGAR';
  @IsString() @MinLength(10) @MaxLength(500) motivo!: string;
}

/**
 * Ingreso autorizado de palabra o por teléfono por el responsable de la vivienda.
 * Queda como solicitud AUTORIZADA con quién autorizó, por qué canal y quién lo declaró (el guardia).
 */
export class AutorizacionVerbalDto {
  @IsOptional()
  @IsUUID()
  clave_envio?: string;
  @IsIn(['visita', 'delivery', 'trabajador']) tipo_visita!:
    | 'visita'
    | 'delivery'
    | 'trabajador';
  @IsString() @IsNotEmpty() @MaxLength(100) lugar_destino!: string;
  @IsOptional() @IsInt() @Min(1) id_casa?: number;
  @IsOptional() @IsString() @MaxLength(100) nombre_visita?: string;
  @IsOptional()
  @NormalizarRut()
  @IsRutChileno({ message: 'RUT inválido. Ej: 12345678-5' })
  rut?: string;
  @IsOptional() @IsString() @MaxLength(10) patente?: string;
  @IsOptional() @IsString() @MaxLength(20) tipo_vehiculo?: string;
  /** Cómo autorizó el responsable (por defecto: autorizado por el responsable, sin precisar canal). */
  @IsOptional()
  @IsIn(['VERBAL', 'TELEFONICA', 'RESPONSABLE'])
  canal?: 'VERBAL' | 'TELEFONICA' | 'RESPONSABLE';
  /** Nombre de quien autorizó (responsable de la vivienda). */
  @IsString() @IsNotEmpty() @MaxLength(60) autorizado_por!: string;
  @IsOptional() @IsString() @MaxLength(300) observacion?: string;
  /** Otras personas que entran en el mismo vehículo (nombre y RUT opcional). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ACOMPANANTES_QR)
  @ValidateNested({ each: true })
  @Type(() => AcompananteDto)
  acompanantes?: AcompananteDto[];
}
