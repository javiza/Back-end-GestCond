import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { requireJwtSecret } from '../jwt-secret';
import { tokenDeCookie } from '../sesion-cookie';
import { JwtPayload, SesionValidator } from '../sesion-validator.service';

export type { JwtPayload } from '../sesion-validator.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly sesion: SesionValidator,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: { headers?: Record<string, string | undefined> }) =>
          tokenDeCookie({ headers: req?.headers ?? {} } as never),
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: requireJwtSecret(config.get<string>('JWT_SECRET')),
    });
  }

  validate(payload: JwtPayload) {
    return this.sesion.validar(payload);
  }
}
