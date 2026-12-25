import { JwtService } from '@nestjs/jwt';
import { requireJwtSecret } from './jwt-secret';

/**
 * Token que solo sirve para cerrar la sesión más tarde (si el cierre se hizo sin señal).
 * Se firma con otra clave: nunca vale como token de sesión.
 */
export const claveRevocacion = () =>
  `${requireJwtSecret(process.env.JWT_SECRET)}:revocar`;

export function firmarRevocacion(
  jwt: JwtService,
  sub: number,
  tv: number,
): string {
  return jwt.sign({ sub, tv }, { secret: claveRevocacion(), expiresIn: '7d' });
}
