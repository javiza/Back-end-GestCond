import { IsInt, IsOptional } from 'class-validator';

export class GuardiaRondaDto {
  /** Sin valor o null: el turno queda sin guardia de ronda. */
  @IsOptional()
  @IsInt({ message: 'El guardia de ronda debe ser un ID válido.' })
  id_guardia?: number | null;
}
