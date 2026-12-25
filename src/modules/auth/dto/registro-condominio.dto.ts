import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';

const limpiarRut = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[.\s]/g, '').toUpperCase() : value;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const minusculas = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export const MODALIDADES_REGISTRO = ['TRIAL', 'PAGAR_AHORA'] as const;

export const TIPOS_VIA = [
  'Calle',
  'Avenida',
  'Pasaje',
  'Camino',
  'Otro',
] as const;

/**
 * Registro de un nuevo condominio (tenant) junto con su administrador inicial.
 */
export class RegistroCondominioDto {
  // ---------- Condominio ----------
  @ApiProperty({ example: 'Condominio Los Alerces' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'El nombre de la organización es obligatorio' })
  @MaxLength(150)
  nombre: string;

  @ApiProperty({ example: '76123456-7', description: 'RUT de la organización' })
  @Transform(limpiarRut)
  @NormalizarRut()
  @IsRutChileno({ message: 'El RUT de la organización no es válido' })
  rut: string;

  @ApiProperty({
    example: 'contacto@condominio.cl',
    description: 'Correo de contacto de la organización',
  })
  @Transform(minusculas)
  @IsEmail({}, { message: 'El correo de la organización no es válido' })
  @MaxLength(100)
  correo: string;

  // ---------- Dirección ----------
  @ApiProperty({ enum: TIPOS_VIA, example: 'Avenida' })
  @IsIn(TIPOS_VIA, { message: 'Tipo de vía no válido' })
  tipo_via: string;

  @ApiProperty({ example: 'Los Aromos' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'La calle es obligatoria' })
  @MaxLength(120)
  calle: string;

  @ApiProperty({ example: '1234', description: 'Numeración' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'La numeración es obligatoria' })
  @MaxLength(20)
  numero: string;

  @ApiProperty({ example: 'Chillán' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'La comuna es obligatoria' })
  @MaxLength(80)
  comuna: string;

  @ApiProperty({ example: 'Chillán' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'La ciudad es obligatoria' })
  @MaxLength(80)
  ciudad: string;

  @ApiProperty({ example: 'Ñuble' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'La región es obligatoria' })
  @MaxLength(80)
  region: string;

  @ApiProperty({
    example: 'CL',
    description: 'Código de país ISO 3166-1 alfa-2',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z]{2}$/, {
    message: 'País no válido (código de 2 letras, ej: CL)',
  })
  pais: string;

  // ---------- Administrador ----------
  @ApiProperty({ example: 'María González' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'El nombre del administrador es obligatorio' })
  @MaxLength(100)
  admin_nombre: string;

  @ApiProperty({ example: '12345678-5', description: 'RUT del administrador' })
  @Transform(limpiarRut)
  @NormalizarRut()
  @IsRutChileno({ message: 'El RUT del administrador no es válido' })
  admin_rut: string;

  @ApiProperty({
    example: 'admin@condominio.cl',
    description: 'Correo con el que iniciará sesión',
  })
  @Transform(minusculas)
  @IsEmail({}, { message: 'El correo del administrador no es válido' })
  @MaxLength(100)
  admin_email: string;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres' })
  @MaxLength(128)
  @Matches(/^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[\W_]).{8,128}$/, {
    message:
      'La contraseña debe contener mayúscula, minúscula, número y símbolo',
  })
  admin_password: string;

  // ---------- Plan ----------
  @ApiProperty({
    enum: MODALIDADES_REGISTRO,
    required: false,
    default: 'TRIAL',
    description:
      'TRIAL: 14 días gratis y luego cobro mensual. PAGAR_AHORA: se cobra el primer mes al inscribir la tarjeta y el plan queda activo.',
  })
  @IsOptional()
  @IsIn(MODALIDADES_REGISTRO, {
    message: 'Modalidad no válida',
  })
  modalidad?: 'TRIAL' | 'PAGAR_AHORA';

  // ---------- Tratamiento de datos personales ----------
  @ApiProperty({
    example: true,
    description:
      'Aceptación de la política de privacidad y del tratamiento de datos personales (Ley N° 19.628). Debe ser true.',
  })
  @IsBoolean({ message: 'Debes aceptar el tratamiento de datos personales' })
  @Equals(true, {
    message:
      'Debes aceptar el tratamiento de datos personales para registrarte',
  })
  acepta_tratamiento_datos: boolean;
}
