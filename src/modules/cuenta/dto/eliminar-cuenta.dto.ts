import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class EliminarCuentaDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;

  /** Debe escribirse exactamente ELIMINAR: evita borrados por un clic accidental. */
  @Matches(/^ELIMINAR$/, { message: 'Escribe ELIMINAR para confirmar' })
  confirmacion: string;
}
