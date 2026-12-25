import { IsString, MaxLength } from 'class-validator';

export class RevocarDto {
  @IsString()
  @MaxLength(1000)
  token!: string;
}
