import { IsInt } from 'class-validator';

export class RelevoDto {
  @IsInt({ message: 'Elige el guardia que queda a cargo.' })
  id_guardia: number;
}
