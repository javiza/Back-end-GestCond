import {
  esEmpresa,
  MENSAJE_SOLO_PERSONAL,
} from '../../common/tenant/solo-personal';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UsuariosService } from '../usuarios/usuarios.service';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { esMiembroOperativo } from '../../common/tenant/membresia';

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

export interface UsuarioAutenticado {
  id: number;
  email: string;
  rol: RolUsuario;
  nombre: string;
  id_guardia: number | null;
  condominio_id: number | null;
}

/**
 * Única fuente de verdad para decidir si un token sigue siendo válido. La usan JwtStrategy (HTTP) y
 * RegistrosGateway (WebSocket), de modo que ambos canales aplican exactamente las mismas reglas:
 * usuario activo, mismo rol, token_version vigente, membresía en un condominio habilitado y guardia vigente.
 */
@Injectable()
export class SesionValidator {
  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly dataSource: DataSource,
  ) {}

  async validar(payload: JwtPayload): Promise<UsuarioAutenticado> {
    if (!payload?.sub || !payload?.email || !payload?.rol) {
      throw new UnauthorizedException('Token inválido o incompleto');
    }

    const rolesPermitidos: string[] = Object.values(RolUsuario);
    if (!rolesPermitidos.includes(payload.rol)) {
      throw new UnauthorizedException('Rol no autorizado en el token');
    }

    // Revalida contra la BD: usuario desactivado o rol cambiado => token inválido.
    const usuario = await this.usuariosService.findActivoById(payload.sub);
    if (!usuario || (usuario.rol as string) !== payload.rol) {
      throw new UnauthorizedException('Sesión inválida o usuario desactivado');
    }

    // token_version: se incrementa al desactivar al usuario o cambiar su contraseña/rol. Un token
    // emitido antes (o sin versión) deja de valer de inmediato.
    if (
      typeof payload.tv !== 'number' ||
      payload.tv !== usuario.token_version
    ) {
      throw new UnauthorizedException(
        'Sesión revocada, inicia sesión nuevamente',
      );
    }

    // El condominio y el guardia del token NO se aceptan a ciegas: se revalidan contra la BD.
    const esSuperAdmin = usuario.rol === RolUsuario.SUPER_ADMIN;
    const condominioId = esSuperAdmin ? null : (payload.condominio_id ?? null);
    if (!esSuperAdmin && condominioId === null) {
      throw new UnauthorizedException('Token sin condominio');
    }
    if (condominioId !== null) {
      const operativo = await esMiembroOperativo(
        this.dataSource,
        payload.sub,
        Number(condominioId),
      );
      if (!operativo) {
        throw new UnauthorizedException(
          'Ya no perteneces a este condominio o está deshabilitado',
        );
      }
    }

    // En una empresa no hay sesiones de locatario, tampoco las abiertas antes de elegir ese tipo.
    if (
      usuario.rol === RolUsuario.LOCATARIO &&
      (await esEmpresa(this.dataSource, Number(condominioId)))
    ) {
      throw new UnauthorizedException(MENSAJE_SOLO_PERSONAL);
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
        throw new UnauthorizedException(
          'Guardia inactivo o no asociado a tu usuario',
        );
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
