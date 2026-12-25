import { IsIn, IsInt, IsOptional, Min } from 'class-validator';

export class ActualizarSuscripcionPlataformaDto {
  @IsOptional()
  @IsIn(['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED', 'EXPIRED'])
  estado?:
    | 'TRIAL'
    | 'ACTIVE'
    | 'PAST_DUE'
    | 'SUSPENDED'
    | 'CANCELLED'
    | 'EXPIRED';

  @IsOptional()
  @IsInt()
  @Min(1)
  plan_id?: number;
}
