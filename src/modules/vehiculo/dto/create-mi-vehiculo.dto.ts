import { OmitType } from '@nestjs/swagger';
import { CreateVehiculoDto } from './create-vehiculo.dto';

/**
 * Vehículo registrado por un locatario: la casa y el residente salen de su sesión,
 * solo puede indicar (opcional) uno de sus familiares como dueño.
 */
export class CreateMiVehiculoDto extends OmitType(CreateVehiculoDto, [
  'id_casa',
  'id_residente',
] as const) {}
