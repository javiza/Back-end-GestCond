import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsuariosService } from '../usuarios/usuarios.service';
import { requireJwtSecret } from './jwt-secret';

export interface JwtPayload {
  sub: number;
  email: string;
  rol: 'administrador' | 'guardia' | 'locatario';
  nombre: string;
  id_guardia?: number | null;
  condominio_id?: number | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(
    config: ConfigService,
    private readonly usuariosService: UsuariosService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireJwtSecret(config.get<string>('JWT_SECRET')),
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload?.sub || !payload?.email || !payload?.rol) {
      throw new UnauthorizedException('Token inválido o incompleto');
    }

    const rolesPermitidos = ['administrador', 'guardia', 'locatario'];
    if (!rolesPermitidos.includes(payload.rol)) {
      throw new UnauthorizedException('Rol no autorizado en el token');
    }

    // Revalida contra la BD: usuario desactivado o rol cambiado => token inválido.
    const usuario = await this.usuariosService.findActivoById(payload.sub);
    if (!usuario || usuario.rol !== payload.rol) {
      throw new UnauthorizedException('Sesión inválida o usuario desactivado');
    }

    return {
      id: payload.sub,
      email: payload.email,
      rol: usuario.rol,
      nombre: payload.nombre || 'Sin nombre',
      id_guardia: payload.id_guardia || null,
      condominio_id: payload.condominio_id ?? null,
    };
  }
}
