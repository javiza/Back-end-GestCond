import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MinLength,
  Matches,
  IsIn,
  IsInt,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsRutChileno,
  NormalizarRut,
} from '../../../common/validators/rut.validator';
import { RolUsuario, ROLES_ASIGNABLES } from '../entities/usuarios.entity';
export class CreateUsuarioDto {
  @ApiProperty({
    example: 'Juan Pérez',
    description: 'Nombre completo del usuario',
  })
  @IsNotEmpty()
  @IsString()
  nombre: string;

  @ApiProperty({
    example: '12345678-5',
    description: 'RUT chileno válido con guion',
  })
  @IsNotEmpty()
  @NormalizarRut()
  @IsRutChileno({ message: 'El RUT no es válido' })
  rut: string;

  @ApiProperty({ example: 'juan@correo.cl', description: 'Email del usuario' })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'Password123!',
    description: 'Contraseña segura (mínimo 8 caracteres)',
  })
  @IsNotEmpty()
  @MinLength(8)
  @Matches(/^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[\W_]).{8,128}$/, {
    message:
      'La contraseña debe contener mayúscula, minúscula, número y símbolo',
  })
  password: string;

  @ApiProperty({ example: 'administrador', enum: ROLES_ASIGNABLES })
  @IsIn(ROLES_ASIGNABLES, {
    message: 'El rol debe ser administrador, guardia o locatario',
  })
  rol: RolUsuario;

  @ApiPropertyOptional({
    example: 1,
    description: 'Casa de la comunidad. Obligatoria si el rol es locatario.',
  })
  @ValidateIf((o) => o.rol === RolUsuario.LOCATARIO)
  @IsInt({ message: 'Debes seleccionar la casa del locatario.' })
  @Min(1, { message: 'Debes seleccionar la casa del locatario.' })
  id_casa?: number;
}
