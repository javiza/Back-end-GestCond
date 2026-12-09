import { SetMetadata } from '@nestjs/common';

export const PERMITIR_SIN_SUSCRIPCION = 'permitir_sin_suscripcion';
/** Marca rutas que deben funcionar aunque la suscripción esté pendiente/inactiva (p. ej. para pagar). */
export const PermitirSinSuscripcion = () =>
  SetMetadata(PERMITIR_SIN_SUSCRIPCION, true);
