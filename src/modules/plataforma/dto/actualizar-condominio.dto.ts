import { IsIn } from 'class-validator';

export class ActualizarEstadoCondominioDto {
  @IsIn(['ACTIVO', 'SUSPENDIDO', 'INACTIVO'])
  estado: 'ACTIVO' | 'SUSPENDIDO' | 'INACTIVO';
}
