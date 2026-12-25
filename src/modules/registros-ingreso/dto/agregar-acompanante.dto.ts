import { IsOptional, IsUUID } from 'class-validator';
import { AcompananteDto } from '../../autorizacion_qr/dto/acompanante.dto';

export class AgregarAcompananteDto extends AcompananteDto {
  @IsOptional()
  @IsUUID()
  clave_envio?: string;
}
