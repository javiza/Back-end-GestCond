import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const TIPOS_DERECHO = [
  'acceso',
  'rectificacion',
  'supresion',
  'oposicion',
  'portabilidad',
  'bloqueo',
] as const;

export class SolicitudDerechoDto {
  @IsIn(TIPOS_DERECHO, { message: 'Tipo de solicitud no válido' })
  tipo: (typeof TIPOS_DERECHO)[number];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  detalle?: string;
}

export class AceptarPoliticaDto {
  @IsString()
  @MaxLength(20)
  version: string;
}

export class MarcarTutorialDto {
  @IsIn(['completado', 'omitido'])
  estado: 'completado' | 'omitido';

  /** Recorrido aparte del principal del rol (hoy solo el del guardia de ronda). */
  @IsOptional()
  @IsIn(['ronda'])
  recorrido?: 'ronda';
}
