import {
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { UsuariosService } from '../usuarios/usuarios.service';
import { LoginDto } from './dto/login.dto';
import { claveRevocacion, firmarRevocacion } from './revocacion';
import { RolUsuario, Usuario } from '../usuarios/entities/usuarios.entity';
import { ESTADOS_CONDOMINIO_BLOQUEADOS } from '../../common/tenant/membresia';

// Hash descartable (mismo costo que los reales, 10) para comparar cuando el correo no existe o el
// usuario está inactivo: así la respuesta tarda lo mismo y no revela qué correos están registrados.
const HASH_SENUELO = bcrypt.hashSync('contraseña-senuelo-no-valida', 10);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usuariosService: UsuariosService,
    private readonly jwtService: JwtService,
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {}

  async validateUser(email: string, password: string): Promise<Usuario> {
    try {
      const user = await this.usuariosService.findByEmail(email);

      // Siempre se ejecuta un bcrypt.compare, exista o no el usuario.
      const passwordValid = await bcrypt.compare(
        password,
        user?.password ?? HASH_SENUELO,
      );

      if (!user || !user.activo || !passwordValid) {
        throw new UnauthorizedException('Credenciales inválidas');
      }

      return user;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new InternalServerErrorException('Error al validar credenciales');
    }
  }

  async login(loginDto: LoginDto) {
    const user = await this.validateUser(loginDto.email, loginDto.password);
    return this.emitirSesion(user);
  }

  /**
   * Una misma persona (mismo RUT y correo) puede ser dueña en varios condominios: tiene una membresía
   * por condominio y una sola cuenta. Aquí se le emite una sesión nueva en el condominio elegido.
   */
  async cambiarCondominio(usuarioId: number, condominioId: number) {
    const user = await this.usuariosService.findByIdParaSesion(usuarioId);
    if (!user || !user.activo)
      throw new UnauthorizedException('Sesión inválida');
    const pertenece = (await this.condominiosDe(user.id, user.rol)).some(
      (c) => c.id === condominioId,
    );
    if (!pertenece) {
      throw new ForbiddenException('No perteneces a ese condominio');
    }
    return this.emitirSesion(user, condominioId);
  }

  /** Condominios habilitados del usuario (los suspendidos o dados de baja no se ofrecen). */
  private async condominiosDe(
    usuarioId: number,
    rol: RolUsuario,
  ): Promise<{ id: number; nombre: string }[]> {
    const rows = await this.dataSource?.query(
      `SELECT uc.condominio_id, c.nombre AS condominio_nombre
         FROM usuario_condominio uc
         JOIN condominios c ON c.id = uc.condominio_id
        WHERE uc.usuario_id = $1 AND uc.activo = TRUE
          AND c.estado <> ALL($2::text[])
          AND NOT ($3::text = 'locatario' AND COALESCE(c.tipo_unidad, '') = 'empresa')
        ORDER BY uc.es_principal DESC, uc.id ASC`,
      [usuarioId, ESTADOS_CONDOMINIO_BLOQUEADOS, rol],
    );
    return (rows ?? []).map((r: any) => ({
      id: Number(r.condominio_id),
      nombre: r.condominio_nombre,
    }));
  }

  private async emitirSesion(user: Usuario, condominioElegido?: number) {
    let idGuardia: number | null = null;
    let nombreGuardia: string | null = null;
    let condominioId: number | null = null;
    let condominioNombre: string | null = null;
    let condominios: { id: number; nombre: string }[] = [];

    // Estas consultas ya no se tragan los errores: si fallan, el login falla (500) en vez de emitir
    // un token sin condominio o sin guardia que luego se comporta de forma confusa.
    try {
      const guardia = await this.usuariosService.findGuardiaByUsuarioId(
        user.id,
      );
      if (guardia) {
        idGuardia = guardia.id;
        nombreGuardia = guardia.nombre;
      }

      // Condominio de la sesión: el elegido o, si no, el principal (el super_admin no tiene membresía).
      if (user.rol !== RolUsuario.SUPER_ADMIN) {
        condominios = (await this.condominiosDe(user.id, user.rol)) ?? [];
        const elegido =
          condominios.find((c) => c.id === condominioElegido) ?? condominios[0];
        condominioId = elegido?.id ?? null;
        condominioNombre = elegido?.nombre ?? null;
      }
    } catch (error) {
      this.logger.error(
        `Login: no se pudo resolver guardia/condominio del usuario ${user.id}`,
        (error as Error)?.stack,
      );
      throw new InternalServerErrorException('Error al iniciar sesión');
    }

    if (user.rol !== RolUsuario.SUPER_ADMIN && condominioId === null) {
      // Se distingue al colaborador de una empresa para explicarle por qué no puede entrar.
      const enEmpresa =
        user.rol === RolUsuario.LOCATARIO &&
        !!(
          await this.dataSource?.query(
            `SELECT 1 FROM usuario_condominio uc JOIN condominios c ON c.id = uc.condominio_id
            WHERE uc.usuario_id = $1 AND uc.activo = TRUE AND c.tipo_unidad = 'empresa' LIMIT 1`,
            [user.id],
          )
        )?.length;
      throw new ForbiddenException(
        enEmpresa
          ? 'En una empresa solo ingresan administradores y guardias.'
          : 'Tu usuario no tiene un condominio habilitado asignado',
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      rol: user.rol,
      nombre: nombreGuardia || user.nombre,
      id_guardia: idGuardia,
      condominio_id: condominioId,
      tv: user.token_version,
    };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: process.env.JWT_EXPIRES_IN || '12h',
    });

    return {
      message: 'Inicio de sesión exitoso',
      access_token: accessToken,
      token_revocacion: firmarRevocacion(
        this.jwtService,
        user.id,
        user.token_version,
      ),
      user: {
        id: user.id,
        id_guardia: idGuardia,
        nombre: nombreGuardia || user.nombre,
        email: user.email,
        rol: user.rol,
        condominio_id: condominioId,
        condominio_nombre: condominioNombre,
        // Solo si la persona tiene más de un condominio: el front muestra el selector.
        condominios: condominios.length > 1 ? condominios : undefined,
      },
    };
  }

  /**
   * Perfil para el encabezado de la app: lo que trae el token más el nombre del condominio.
   * Sirve también a las sesiones iniciadas antes de que el login devolviera ese nombre.
   */
  async getPerfil(reqUser: any) {
    let condominioNombre: string | null = null;
    const condominioId = reqUser?.condominio_id ?? reqUser?.condominioId;
    if (condominioId) {
      try {
        const rows = await this.dataSource?.query(
          `SELECT nombre FROM condominios WHERE id = $1`,
          [condominioId],
        );
        condominioNombre = rows?.[0]?.nombre ?? null;
      } catch (error) {
        this.logger.warn(
          `Perfil: no se pudo leer el nombre del condominio ${condominioId}: ${(error as Error)?.message}`,
        );
      }
    }
    return { ...reqUser, condominio_nombre: condominioNombre };
  }

  /**
   * Revoca todas las sesiones emitidas para el usuario dueño del JWT.
   * Se verifica la firma incluso si el token ya expiró: así logout puede limpiar una cookie
   * expirada sin confiar nunca en un userId enviado por el cliente.
   */
  async revocarSesion(token?: string): Promise<void> {
    if (!token || !this.dataSource) return;
    try {
      const payload = this.jwtService.verify<{ sub?: number }>(token, {
        ignoreExpiration: true,
      });
      if (Number.isInteger(payload?.sub) && Number(payload.sub) > 0) {
        await this.dataSource.query(
          `UPDATE usuarios SET token_version = token_version + 1 WHERE id = $1`,
          [Number(payload.sub)],
        );
      }
    } catch {
      // Logout debe ser idempotente: un token ausente, manipulado o de otra clave
      // no revoca usuarios y tampoco impide borrar la cookie del navegador.
    }
  }

  /**
   * Cierre de sesión pendiente (hecho sin señal). Solo revoca si la cuenta sigue en la misma
   * versión con la que se emitió: repetirlo no tiene efecto.
   */
  async revocarPendiente(token: string): Promise<void> {
    if (!this.dataSource) return;
    let payload: { sub: number; tv: number };
    try {
      payload = this.jwtService.verify(token, { secret: claveRevocacion() });
    } catch {
      return; // token inválido o vencido: no hay nada que revocar
    }
    await this.dataSource.query(
      `UPDATE usuarios SET token_version = token_version + 1 WHERE id = $1 AND token_version = $2`,
      [payload.sub, payload.tv],
    );
  }

  verifyToken(token: string) {
    try {
      return this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }
  }
}
