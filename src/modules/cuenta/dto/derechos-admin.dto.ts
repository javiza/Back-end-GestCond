import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TIPOS_DERECHO } from './derechos.dto';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Solicitud de una persona sin cuenta (visita, proveedor…) que la administración registra. */
export class RegistrarSolicitudTitularDto {
  @IsIn(TIPOS_DERECHO, { message: 'Tipo de solicitud no válido' })
  tipo: (typeof TIPOS_DERECHO)[number];

  @Transform(trim)
  @Matches(/^\d{7,8}-[\dkK]$/, { message: 'RUT inválido (formato 12345678-9)' })
  titular_rut: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(150)
  titular_nombre?: string;

  @IsOptional()
  @Transform(trim)
  @IsEmail()
  @MaxLength(100)
  titular_email?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  detalle?: string;
}

export const ORIGENES_SOLICITUD = ['usuario', 'titular'] as const;
export type OrigenSolicitud = (typeof ORIGENES_SOLICITUD)[number];

export class GestionarSolicitudDto {
  @IsOptional()
  @IsIn(['en_proceso', 'resuelta', 'rechazada'], {
    message: 'Estado no válido',
  })
  estado?: 'en_proceso' | 'resuelta' | 'rechazada';

  /** Respuesta al titular. Obligatoria (fundada) al rechazar o prorrogar. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(10, {
    message: 'La respuesta debe explicar el motivo (mínimo 10 caracteres)',
  })
  @MaxLength(1000)
  respuesta?: string;

  /** Prórroga única por 30 días corridos más; exige indicar el motivo en `respuesta`. */
  @IsOptional()
  @IsBoolean()
  prorrogar?: boolean;
}
