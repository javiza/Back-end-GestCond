import {
  IsDateString,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CrearComunidadItemDto {
  @IsString()
  @MaxLength(120)
  titulo: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  detalle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  unidad?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  recurso?: string;

  @IsOptional()
  @IsDateString()
  fecha_inicio?: string;

  @IsOptional()
  @IsDateString()
  fecha_fin?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  usuario_destino_id?: number;

  @IsOptional()
  @IsObject()
  datos?: Record<string, unknown>;
}

export class CambiarEstadoComunidadDto {
  @IsString()
  @MaxLength(30)
  estado: string;
}
