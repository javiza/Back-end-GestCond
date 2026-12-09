import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  MENSAJE_PASSWORD,
  REGLA_PASSWORD,
} from '../../../common/validators/password';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const minusculas = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class SolicitarCodigoDto {
  @Transform(recortar)
  @IsEmail({}, { message: 'El correo debe tener un formato válido' })
  @MaxLength(100)
  email: string;
}

export class RestablecerPasswordDto extends SolicitarCodigoDto {
  @Transform(recortar)
  @Matches(/^\d{6}$/, { message: 'El código son 6 dígitos' })
  codigo: string;

  @IsString()
  @Matches(REGLA_PASSWORD, { message: MENSAJE_PASSWORD })
  password_nueva: string;
}

export class CambiarPasswordPropiaDto {
  @IsString()
  @IsNotEmpty({ message: 'Escribe tu contraseña actual' })
  @MaxLength(128)
  password_actual: string;

  @IsString()
  @Matches(REGLA_PASSWORD, { message: MENSAJE_PASSWORD })
  password_nueva: string;
}

export class ActualizarCuentaDto {
  @IsOptional()
  @Transform(recortar)
  @IsString()
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @MaxLength(100)
  nombre?: string;

  @IsOptional()
  @Transform(minusculas)
  @IsEmail({}, { message: 'El correo no es válido' })
  @MaxLength(100)
  email?: string;

  /** Texto vacío = borrar. */
  @IsOptional()
  @Transform(recortar)
  @Matches(/^$|^\+?[0-9 ]{8,20}$/, {
    message: 'Teléfono no válido (ej: +56 9 1234 5678)',
  })
  telefono?: string;

  /** Obligatoria para cambiar el correo. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password_actual?: string;
}
