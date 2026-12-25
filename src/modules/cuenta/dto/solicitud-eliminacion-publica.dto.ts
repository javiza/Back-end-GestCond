import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsInt,
  Matches,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Solicitud externa para iniciar la eliminación de una cuenta individual. No permite dar de baja condominios. */
export class SolicitudEliminacionPublicaDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nombre: string;

  @Transform(lower)
  @IsEmail()
  @MaxLength(100)
  email: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  condominio?: string;

  @IsIn(['residente', 'guardia', 'administrador', 'otro'])
  tipo_cuenta: 'residente' | 'guardia' | 'administrador' | 'otro';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  detalle?: string;
}

/** Código enviado al correo para demostrar control de la cuenta. */
export class VerificarEliminacionPublicaDto {
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  solicitud_id: number;

  @Transform(lower)
  @IsEmail()
  @MaxLength(100)
  email: string;

  @Transform(trim)
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos.' })
  codigo: string;
}
