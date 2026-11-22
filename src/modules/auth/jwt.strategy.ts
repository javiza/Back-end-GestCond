import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { DataSource } from 'typeorm';
import { UsuariosService } from '../usuarios/usuarios.service';
import { esMiembroActivo } from '../../common/tenant/membresia';
import { requireJwtSecret } from './jwt-secret';
import { RolUsuario } from '../usuarios/usuarios.entity';

export interface JwtPayload {
  sub: number;
  email: string;
  rol: 'administrador' | 'guardia' | 'locatario' | 'super_admin';
  nombre: string;
  id_guardia?: number | null;
  condominio_id?: number | null;
  /** Versión de sesión: se compara con usuarios.token_version. */
  tv?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(
    config: ConfigService,
    private readonly usuariosService: UsuariosService,
    private readonly dataSource: DataSource,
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

    const rolesPermitidos: string[] = Object.values(RolUsuario);
    if (!rolesPermitidos.includes(payload.rol)) {
      throw new UnauthorizedException('Rol no autorizado en el token');
    }

    // Revalida contra la BD: usuario desactivado o rol cambiado => token inválido.
    const usuario = await this.usuariosService.findActivoById(payload.sub);
    if (!usuario || usuario.rol !== payload.rol) {
      throw new UnauthorizedException('Sesión inválida o usuario desactivado');
    }

    // token_version: se incrementa al desactivar al usuario o cambiar su contraseña/rol. Un token
    // emitido antes (o sin versión) deja de valer de inmediato.
    if (typeof payload.tv !== 'number' || payload.tv !== usuario.token_version) {
      throw new UnauthorizedException('Sesión revocada, inicia sesión nuevamente');
    }

    // El condominio y el guardia del token NO se aceptan a ciegas: se revalidan contra la BD en cada
    // petición. Así, quitarle la membresía a un usuario (o dar de baja a un guardia) corta su acceso
    // de inmediato en vez de esperar a que venza el token, y un token no sirve para otro condominio.
    const esSuperAdmin = usuario.rol === RolUsuario.SUPER_ADMIN;
    const condominioId = esSuperAdmin ? null : (payload.condominio_id ?? null);
    if (!esSuperAdmin && condominioId === null) {
      throw new UnauthorizedException('Token sin condominio');
    }
    if (condominioId !== null) {
      const miembro = await esMiembroActivo(this.dataSource, payload.sub, Number(condominioId));
      if (!miembro) {
        throw new UnauthorizedException('Ya no perteneces a este condominio');
      }
    }

    const idGuardia = esSuperAdmin ? null : (payload.id_guardia ?? null);
    if (idGuardia !== null) {
      const guardia = await this.dataSource.query(
        `SELECT 1 FROM guardias
          WHERE id = $1 AND id_usuario = $2 AND activo = TRUE
            AND ($3::int IS NULL OR condominio_id = $3::int)
          LIMIT 1`,
        [idGuardia, payload.sub, condominioId],
      );
      if (!guardia.length) {
        throw new UnauthorizedException('Guardia inactivo o no asociado a tu usuario');
      }
    }

    return {
      id: payload.sub,
      email: payload.email,
      rol: usuario.rol,
      nombre: payload.nombre || 'Sin nombre',
      id_guardia: idGuardia,
      condominio_id: condominioId,
    };
  }
}
