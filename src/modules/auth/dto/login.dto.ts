import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

//DTO de autenticación de usuario.
//Valida las credenciales enviadas en el login.

export class LoginDto {
  @ApiProperty({
    example: 'usuario@correo.cl',
    description: 'Correo electrónico registrado del usuario',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail(
    {},
    {
      message: 'El correo debe tener un formato válido (ej: usuario@correo.cl)',
    },
  )
  email: string;

  @ApiProperty({
    example: 'Password123!',
    description: 'Contraseña del usuario registrada en el sistema',
  })
  @IsNotEmpty({ message: 'La contraseña es obligatoria' })
  @IsString()
  @MaxLength(128)
  password: string;
}
