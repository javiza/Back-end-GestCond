import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DataSource, EntityManager } from 'typeorm';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { MailService } from '../comunicaciones/mail.service';
import {
  ActualizarCuentaDto,
  CambiarPasswordPropiaDto,
} from './dto/cuenta.dto';

interface FilaUsuario {
  id: number;
  nombre: string;
  rut: string;
  email: string;
  rol: string;
  password: string;
  token_version: number;
}

/** Cada persona administra SU cuenta: el id siempre sale del token, nunca de la petición. */
import { firmarRevocacion } from '../auth/revocacion';

@Injectable()
export class CuentaService {
  constructor(
    private readonly ds: DataSource,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
  ) {}

  private async usuario(id: number): Promise<FilaUsuario> {
    const r = await this.ds.query(
      `SELECT id, nombre, rut, email, rol::text AS rol, password, token_version
         FROM usuarios WHERE id = $1 AND activo = TRUE`,
      [id],
    );
    if (!r.length) throw new NotFoundException('Cuenta no encontrada.');
    return r[0];
  }

  /** Lee la cuenta comprobando otra vez que el token con que se pide sigue vigente. */
  private async usuarioDeSesion(id: number, token: string) {
    const u = await this.usuario(id);
    const datos = this.jwt.decode(token);
    if (datos?.tv !== u.token_version) {
      throw new ConflictException(
        'Tu cuenta cambió mientras guardabas. Inicia sesión e intenta nuevamente.',
      );
    }
    return u;
  }

  /** Tabla de la ficha (residente o guardia) según el rol. */
  private tablaFicha(rol: string): 'residentes' | 'guardias' | null {
    if (rol === 'locatario') return 'residentes';
    if (rol === 'guardia') return 'guardias';
    return null;
  }

  async ver(sesion: UsuarioAutenticado) {
    const u = await this.usuario(sesion.id);
    const tabla = this.tablaFicha(u.rol);
    let ficha: { telefono: string | null } | undefined;
    if (tabla) {
      [ficha] = await this.ds.query(
        `SELECT telefono FROM ${tabla}
          WHERE id_usuario = $1 AND UPPER(rut) = UPPER($2) AND condominio_id = $3
          ORDER BY activo DESC, id LIMIT 1`,
        [u.id, u.rut, sesion.condominio_id],
      );
    }
    return {
      id: u.id,
      nombre: u.nombre,
      rut: u.rut,
      email: u.email,
      rol: u.rol,
      telefono: ficha?.telefono ?? null,
      /** Solo quien tiene ficha de residente o guardia registra teléfono. */
      tiene_telefono: !!ficha,
    };
  }

  async actualizar(
    sesion: UsuarioAutenticado,
    dto: ActualizarCuentaDto,
    tokenActual: string,
  ) {
    const u = await this.usuarioDeSesion(sesion.id, tokenActual);
    const nombre = dto.nombre ?? u.nombre;
    const cambiaCorreo =
      !!dto.email && dto.email.toLowerCase() !== u.email.toLowerCase();
    const email = cambiaCorreo ? (dto.email as string) : u.email;

    if (cambiaCorreo) {
      await this.exigirPassword(u, dto.password_actual);
      const otro = await this.ds.query(
        `SELECT 1 FROM usuarios WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1`,
        [email, u.id],
      );
      if (otro.length) {
        throw new ConflictException('Ese correo ya está registrado.');
      }
    }

    const tabla = this.tablaFicha(u.rol);
    try {
      await this.ds.transaction(async (m) => {
        // Cambiar el correo (con el que se entra) cierra las demás sesiones
        await this.actualizarSiVigente(
          m,
          `UPDATE usuarios SET nombre = $3, email = CASE WHEN $4::int = 1 THEN $5 ELSE email END,
                  token_version = token_version + $4::int
            WHERE id = $1 AND token_version = $2 RETURNING id`,
          [u.id, u.token_version, nombre, cambiaCorreo ? 1 : 0, email],
        );
        if (cambiaCorreo) {
          await m.query(
            `UPDATE password_reset_codes SET usado_en = now() WHERE usuario_id = $1 AND usado_en IS NULL`,
            [u.id],
          );
        }
        if (tabla) {
          // La ficha propia (mismo RUT) queda con los mismos datos
          await m.query(
            `UPDATE ${tabla} SET nombre = $3, email = $4
              WHERE id_usuario = $1 AND UPPER(rut) = UPPER($2)`,
            [u.id, u.rut, nombre, email],
          );
          if (dto.telefono !== undefined) {
            await m.query(
              `UPDATE ${tabla} SET telefono = $3
                WHERE id_usuario = $1 AND UPPER(rut) = UPPER($2) AND condominio_id = $4`,
              [u.id, u.rut, dto.telefono || null, sesion.condominio_id],
            );
          }
        }
      });
    } catch (e: any) {
      if (e?.code === '23505') {
        throw new ConflictException(
          'Ese correo ya está registrado por otra persona.',
        );
      }
      throw e;
    }

    if (cambiaCorreo) {
      // Aviso al correo anterior
      void this.mail
        .enviarAUsuario(u.id, {
          para: u.email,
          asunto: 'Cambió el correo de tu cuenta',
          texto: `Hola ${nombre}:\n\nEl correo de tu cuenta REGISTERIA cambió a ${email}. Si no fuiste tú, contacta de inmediato al administrador.`,
        })
        .catch(() => undefined);
    }
    return {
      message: 'Datos actualizados.',
      ...(await this.sesionRenovada(
        sesion,
        tokenActual,
        u.token_version + (cambiaCorreo ? 1 : 0),
      )),
      cuenta: await this.ver(sesion),
    };
  }

  async cambiarPassword(
    sesion: UsuarioAutenticado,
    dto: CambiarPasswordPropiaDto,
    tokenActual: string,
  ) {
    const u = await this.usuarioDeSesion(sesion.id, tokenActual);
    await this.exigirPassword(u, dto.password_actual);
    if (dto.password_nueva === dto.password_actual) {
      throw new BadRequestException(
        'La contraseña nueva debe ser distinta de la actual.',
      );
    }
    const hash = await bcrypt.hash(dto.password_nueva, 10);
    await this.ds.transaction(async (m) => {
      await this.actualizarSiVigente(
        m,
        `UPDATE usuarios SET password = $3, token_version = token_version + 1
          WHERE id = $1 AND token_version = $2 RETURNING id`,
        [u.id, u.token_version, hash],
      );
      await m.query(
        `UPDATE password_reset_codes SET usado_en = now() WHERE usuario_id = $1 AND usado_en IS NULL`,
        [u.id],
      );
    });
    void this.mail
      .enviarAUsuario(u.id, {
        para: u.email,
        asunto: 'Tu contraseña fue cambiada',
        texto: `Hola ${u.nombre}:\n\nLa contraseña de tu cuenta REGISTERIA se cambió desde "Mi cuenta". Si no fuiste tú, usa "¿Olvidaste tu contraseña?" y avisa al administrador.`,
      })
      .catch(() => undefined);
    return {
      message:
        'Contraseña actualizada. Se cerraron tus sesiones en otros dispositivos.',
      ...(await this.sesionRenovada(sesion, tokenActual, u.token_version + 1)),
    };
  }

  /**
   * Guarda solo si la sesión sigue vigente: si mientras tanto se restableció la contraseña (u otro
   * cambio revocó las sesiones), esta petición no lo deshace.
   */
  private async actualizarSiVigente(
    m: EntityManager,
    sql: string,
    params: unknown[],
  ) {
    const r = await m.query(sql, params);
    const filas = Array.isArray(r?.[0]) ? r[0] : r;
    if (!filas.length) {
      throw new ConflictException(
        'Tu cuenta cambió mientras guardabas. Inicia sesión e intenta nuevamente.',
      );
    }
  }

  /** 400 y no 401: la app cierra la sesión ante un 401. */
  private async exigirPassword(u: FilaUsuario, password?: string) {
    if (!password || !(await bcrypt.compare(password, u.password))) {
      throw new BadRequestException('La contraseña actual no es correcta.');
    }
  }

  /**
   * Token nuevo para que la sesión en uso siga abierta con los datos actualizados. Vence cuando
   * vencía el anterior: editar la cuenta no alarga la sesión.
   */
  private async sesionRenovada(
    sesion: UsuarioAutenticado,
    tokenActual: string,
    version: number,
  ) {
    const u = await this.usuario(sesion.id);
    const anterior = this.jwt.decode(tokenActual);
    const restante = Math.max(
      1,
      (anterior?.exp ?? 0) - Math.floor(Date.now() / 1000),
    );
    const access_token = this.jwt.sign(
      {
        sub: u.id,
        email: u.email,
        rol: u.rol,
        nombre: u.nombre,
        id_guardia: sesion.id_guardia,
        condominio_id: sesion.condominio_id,
        // La versión que dejó ESTE cambio: si hubo otro después, el token nace revocado
        tv: version,
      },
      { expiresIn: restante },
    );
    return {
      access_token,
      token_revocacion: firmarRevocacion(this.jwt, u.id, version),
      user: { nombre: u.nombre, email: u.email },
    };
  }
}
