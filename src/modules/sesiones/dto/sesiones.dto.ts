import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

export const TIPOS_SESION = ['locatario', 'guardia'] as const;
export type TipoSesion = (typeof TIPOS_SESION)[number];

const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[\W_]).{8,128}$/;
const PASSWORD_MSG = 'La contraseña debe contener mayúscula, minúscula, número y símbolo';

export class CrearSesionDto {
  @ApiProperty({ enum: TIPOS_SESION })
  @IsIn(TIPOS_SESION)
  tipo: TipoSesion;

  @ApiPropertyOptional({ description: 'Requerido si tipo = locatario' })
  @IsOptional() @IsInt() @Min(1)
  id_residente?: number;

  @ApiPropertyOptional({ description: 'Requerido si tipo = guardia' })
  @IsOptional() @IsInt() @Min(1)
  id_guardia?: number;

  @ApiProperty({ example: 'Password123!' })
  @IsString() @MinLength(8) @MaxLength(128)
  @Matches(PASSWORD_REGEX, { message: PASSWORD_MSG })
  password: string;

  @ApiPropertyOptional({ description: 'Solo si la persona no tiene correo registrado (guardia)' })
  @IsOptional() @IsEmail({}, { message: 'El correo no es válido' })
  email?: string;
}

export class CambiarPasswordDto {
  @ApiProperty({ example: 'Password123!' })
  @IsString() @MinLength(8) @MaxLength(128)
  @Matches(PASSWORD_REGEX, { message: PASSWORD_MSG })
  password: string;
}

export class CambiarEstadoDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  activo: boolean;
}
