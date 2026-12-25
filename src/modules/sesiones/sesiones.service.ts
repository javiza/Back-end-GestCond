import {
  esEmpresa,
  MENSAJE_SOLO_PERSONAL,
} from '../../common/tenant/solo-personal';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import {
  CrearSesionDto,
  TipoSesion,
  VerificarSesionDto,
} from './dto/sesiones.dto';

export interface AdminCtx {
  id: number;
  condominio_id?: number | null;
}

/**
 * Sesiones de locatarios (residentes) y guardias: el administrador las habilita desde el
 * registro (casilla + contraseña) y las gestiona (cambiar contraseña, activar/desactivar).
 */
@Injectable()
export class SesionesService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private condominioDe(admin: AdminCtx): number {
    if (!admin.condominio_id) {
      throw new ForbiddenException(
        'Tu usuario no está asociado a un condominio.',
      );
    }
    return admin.condominio_id;
  }

  private tabla(tipo: TipoSesion) {
    return tipo === 'locatario' ? 'residentes' : 'guardias';
  }

  /** Habilita la sesión: crea el usuario con rol locatario/guardia y lo vincula a la ficha. */
  async crear(admin: AdminCtx, dto: CrearSesionDto) {
    const condo = this.condominioDe(admin);
    const esLoc = dto.tipo === 'locatario';
    const id = esLoc ? dto.id_residente : dto.id_guardia;
    if (!id)
      throw new BadRequestException(
        esLoc ? 'Falta id_residente.' : 'Falta id_guardia.',
      );
    const rol = esLoc ? 'locatario' : 'guardia';
    if (esLoc && (await esEmpresa(this.ds, condo)))
      throw new ForbiddenException(MENSAJE_SOLO_PERSONAL);

    return this.ds.transaction(async (em) => {
      const [p] = await em.query(
        `SELECT x.id, x.nombre, x.rut, x.email, x.activo, u.rol::text AS rol_usuario
           FROM ${this.tabla(dto.tipo)} x LEFT JOIN usuarios u ON u.id = x.id_usuario
          WHERE x.id = $1 AND x.condominio_id = $2`,
        [id, condo],
      );
      if (!p)
        throw new NotFoundException(
          `${esLoc ? 'Residente' : 'Guardia'} no encontrado.`,
        );
      if (!p.activo) throw new BadRequestException('La persona está inactiva.');
      // id_usuario puede apuntar al administrador que la registró: eso no es una sesión propia
      if (p.rol_usuario === rol)
        throw new ConflictException('Esta persona ya tiene sesión habilitada.');

      const email = p.email || dto.email;
      if (!email)
        throw new BadRequestException(
          'Debes indicar un correo para la sesión.',
        );

      // Se reutiliza un usuario que ya existía solo si es claramente esta persona: mismo correo,
      // RUT y rol, de este condominio y de ningún otro, y sin otra ficha vinculada.
      const existentes = await em.query(
        `SELECT u.id,
                (LOWER(u.email) = LOWER($1) AND UPPER(u.rut) = UPPER($2) AND u.rol::text = $3
                  AND EXISTS (SELECT 1 FROM usuario_condominio m
                               WHERE m.usuario_id = u.id AND m.condominio_id = $4)
                  AND NOT EXISTS (SELECT 1 FROM usuario_condominio m
                                   WHERE m.usuario_id = u.id AND m.condominio_id <> $4 AND m.activo)
                  AND NOT EXISTS (SELECT 1 FROM ${this.tabla(dto.tipo)} f
                                   WHERE f.id_usuario = u.id AND f.condominio_id = $4 AND f.id <> $5)
                ) AS reutilizable
           FROM usuarios u
          WHERE LOWER(u.email) = LOWER($1) OR UPPER(u.rut) = UPPER($2)`,
        [email, p.rut, rol, condo, p.id],
      );
      if (
        existentes.length > 1 ||
        (existentes.length === 1 && !existentes[0].reutilizable)
      ) {
        throw new ConflictException(
          'El correo o RUT ya pertenece a otro usuario del sistema.',
        );
      }

      const hash = await bcrypt.hash(dto.password, 10);
      let u: { id: number };
      if (existentes.length) {
        u = existentes[0];
        await em.query(
          `UPDATE usuarios SET nombre = $2, password = $3, activo = TRUE,
                  token_version = token_version + 1
            WHERE id = $1`,
          [u.id, p.nombre, hash],
        );
      } else {
        [u] = await em.query(
          `INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [p.nombre, p.rut, email, hash, rol],
        );
      }

      // Membresía solo en este condominio (un trigger transitorio asigna el #1 por defecto)
      await em.query(
        `DELETE FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id <> $2`,
        [u.id, condo],
      );
      await em.query(
        `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
         VALUES ($1,$2,TRUE)
         ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET es_principal = TRUE, activo = TRUE`,
        [u.id, condo],
      );

      if (esLoc) {
        await em.query(`UPDATE residentes SET id_usuario = $1 WHERE id = $2`, [
          u.id,
          p.id,
        ]);
      } else {
        await em.query(
          `UPDATE guardias SET id_usuario = $1, email = COALESCE(email, $3) WHERE id = $2`,
          [u.id, p.id, email],
        );
      }
      return { message: 'Sesión habilitada.', email, rol };
    });
  }

  /**
   * Comprobación previa a guardar la ficha: el RUT y el correo no deben pertenecer a otro
   * usuario del sistema. Mismo criterio que `crear`: solo se admite un usuario existente si es
   * claramente esta persona (mismo correo, RUT y rol, de este condominio únicamente).
   * Responde 409 si hay conflicto.
   */
  async verificar(admin: AdminCtx, dto: VerificarSesionDto) {
    const condo = this.condominioDe(admin);
    const rol = dto.tipo === 'locatario' ? 'locatario' : 'guardia';
    const idFicha =
      dto.tipo === 'locatario' ? dto.id_residente : dto.id_guardia;
    const rut = dto.rut.replace(/[.\s]/g, '').toUpperCase();
    const email = dto.email?.trim() || null;

    // Usuario ya vinculado a la ficha que se está editando (no cuenta como conflicto)
    let idUsuarioPropio: number | null = null;
    if (idFicha) {
      const [f] = await this.ds.query(
        `SELECT x.id_usuario FROM ${this.tabla(dto.tipo)} x
          WHERE x.id = $1 AND x.condominio_id = $2`,
        [idFicha, condo],
      );
      idUsuarioPropio = f?.id_usuario ?? null;
    }

    const coincidencias = await this.ds.query(
      `SELECT u.id,
              (($2::text IS NOT NULL AND LOWER(u.email) = LOWER($2))
                AND REPLACE(REPLACE(UPPER(u.rut), '.', ''), ' ', '') = $1
                AND u.rol::text = $3
                AND EXISTS (SELECT 1 FROM usuario_condominio m
                             WHERE m.usuario_id = u.id AND m.condominio_id = $4)
                AND NOT EXISTS (SELECT 1 FROM usuario_condominio m
                                 WHERE m.usuario_id = u.id AND m.condominio_id <> $4 AND m.activo)
                AND NOT EXISTS (SELECT 1 FROM ${this.tabla(dto.tipo)} f
                                 WHERE f.id_usuario = u.id AND f.condominio_id = $4
                                   AND f.id <> COALESCE($5::int, -1))
              ) AS reutilizable
         FROM usuarios u
        WHERE REPLACE(REPLACE(UPPER(u.rut), '.', ''), ' ', '') = $1
           OR ($2::text IS NOT NULL AND LOWER(u.email) = LOWER($2))`,
      [rut, email, rol, condo, idFicha ?? null],
    );

    // Se ignora el usuario de la propia ficha; el resto sigue el criterio de `crear`
    const ajenos = coincidencias.filter(
      (u: { id: number }) => u.id !== idUsuarioPropio,
    );
    if (ajenos.length > 1 || (ajenos.length === 1 && !ajenos[0].reutilizable)) {
      throw new ConflictException(
        'El correo o RUT ya pertenece a otro usuario del sistema.',
      );
    }
    return { disponible: true };
  }

  /** Usuario propio (locatario/guardia) de la ficha, validando condominio. */
  private async usuarioDe(admin: AdminCtx, tipo: TipoSesion, id: number) {
    const condo = this.condominioDe(admin);
    const [r] = await this.ds.query(
      `SELECT u.id AS id_usuario
         FROM ${this.tabla(tipo)} x JOIN usuarios u ON u.id = x.id_usuario
        WHERE x.id = $1 AND x.condominio_id = $2 AND u.rol::text = $3`,
      [id, condo, tipo],
    );
    if (!r)
      throw new NotFoundException('Esa persona no tiene sesión habilitada.');
    return r.id_usuario as number;
  }

  async cambiarPassword(
    admin: AdminCtx,
    tipo: TipoSesion,
    id: number,
    password: string,
  ) {
    const idUsuario = await this.usuarioDe(admin, tipo, id);
    await this.ds.query(`UPDATE usuarios SET password = $2 WHERE id = $1`, [
      idUsuario,
      await bcrypt.hash(password, 10),
    ]);
    return { message: 'Contraseña actualizada.' };
  }

  async cambiarEstado(
    admin: AdminCtx,
    tipo: TipoSesion,
    id: number,
    activo: boolean,
  ) {
    const idUsuario = await this.usuarioDe(admin, tipo, id);
    await this.ds.query(`UPDATE usuarios SET activo = $2 WHERE id = $1`, [
      idUsuario,
      activo,
    ]);
    return { message: activo ? 'Sesión activada.' : 'Sesión desactivada.' };
  }

  /** Estado de sesión de cada locatario/guardia del condominio. */
  async listar(admin: AdminCtx, tipo: TipoSesion) {
    const condo = this.condominioDe(admin);
    return this.ds.query(
      `SELECT x.id, x.nombre, x.rut, x.email, x.activo AS ficha_activa,
              (u.rol::text = $2) AS tiene_sesion,
              CASE WHEN u.rol::text = $2 THEN u.activo ELSE NULL END AS sesion_activa
         FROM ${this.tabla(tipo)} x LEFT JOIN usuarios u ON u.id = x.id_usuario
        WHERE x.condominio_id = $1
        ORDER BY x.nombre ASC`,
      [condo, tipo],
    );
  }
}
