import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const TIPOS_SESION = ['locatario', 'guardia'] as const;
export type TipoSesion = (typeof TIPOS_SESION)[number];

const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[\W_]).{8,128}$/;
const PASSWORD_MSG =
  'La contraseña debe contener mayúscula, minúscula, número y símbolo';

export class CrearSesionDto {
  @ApiProperty({ enum: TIPOS_SESION })
  @IsIn(TIPOS_SESION)
  tipo: TipoSesion;

  @ApiPropertyOptional({ description: 'Requerido si tipo = locatario' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_residente?: number;

  @ApiPropertyOptional({ description: 'Requerido si tipo = guardia' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_guardia?: number;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(PASSWORD_REGEX, { message: PASSWORD_MSG })
  password: string;

  @ApiPropertyOptional({
    description: 'Solo si la persona no tiene correo registrado (guardia)',
  })
  @IsOptional()
  @IsEmail({}, { message: 'El correo no es válido' })
  email?: string;
}

export class CambiarPasswordDto {
  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(PASSWORD_REGEX, { message: PASSWORD_MSG })
  password: string;
}

export class CambiarEstadoDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  activo: boolean;
}

/** Comprobación previa a guardar la ficha: el RUT y el correo no deben pertenecer a otro usuario. */
export class VerificarSesionDto {
  @ApiProperty({ enum: TIPOS_SESION })
  @IsIn(TIPOS_SESION)
  tipo!: TipoSesion;

  @ApiProperty({ example: '12345678-9' })
  @IsString()
  @Matches(/^\d{1,3}(\.?\d{3}){2}-[\dKk]$|^\d{7,8}-[\dKk]$/, {
    message: 'El RUT no tiene un formato válido (ej: 12345678-9)',
  })
  rut!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'El correo no es válido' })
  email?: string;

  @ApiPropertyOptional({
    description: 'Ficha que se está editando (si ya existe)',
  })
  @IsOptional()
  @IsInt()
  id_residente?: number;

  @ApiPropertyOptional({
    description: 'Ficha que se está editando (si ya existe)',
  })
  @IsOptional()
  @IsInt()
  id_guardia?: number;
}
