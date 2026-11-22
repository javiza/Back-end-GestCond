import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, SelectQueryBuilder } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { Usuario } from './usuarios.entity';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';
import { Guardia } from '../guardias/guardia.entity';

const COLUMNAS_PUBLICAS = [
  'u.id',
  'u.nombre',
  'u.rut',
  'u.email',
  'u.rol',
  'u.activo',
  'u.fecha_creacion',
];

@Injectable()
export class UsuariosService {
  constructor(
    @InjectRepository(Usuario)
    private readonly usuariosRepo: Repository<Usuario>,
    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Nunca devolver el hash de la contraseña en respuestas de la API. */
  private sinPassword<T extends { password?: string }>(u: T): T {
    delete u.password;
    return u;
  }

  /**
   * usuarios no tiene condominio_id: el tenant está en usuario_condominio.
   * Se filtra con EXISTS (no con JOIN) para no duplicar filas si hubiera varias membresías.
   */
  private consultaDelCondominio(condominioId: number): SelectQueryBuilder<Usuario> {
    return this.usuariosRepo
      .createQueryBuilder('u')
      .select(COLUMNAS_PUBLICAS)
      .where(
        `EXISTS (SELECT 1 FROM usuario_condominio uc
                  WHERE uc.usuario_id = u.id AND uc.condominio_id = :condominioId AND uc.activo = TRUE)`,
        { condominioId },
      );
  }

  /** ¿Tiene el usuario membresía activa en algún OTRO condominio? */
  private async tieneOtrosCondominios(usuarioId: number, condominioId: number): Promise<boolean> {
    const filas = await this.dataSource.query(
      `SELECT 1 FROM usuario_condominio
        WHERE usuario_id = $1 AND condominio_id <> $2 AND activo = TRUE LIMIT 1`,
      [usuarioId, condominioId],
    );
    return filas.length > 0;
  }

  /** Crea el usuario y su membresía en el condominio del administrador, en una sola transacción. */
  async create(dto: CreateUsuarioDto, condominioId: number): Promise<Usuario> {
    const hashedPassword = await bcrypt.hash(dto.password, 10);
    try {
      return await this.dataSource.transaction(async (em) => {
        const guardado = await em.save(
          em.create(Usuario, { ...dto, password: hashedPassword }),
        );
        // Un trigger transitorio (hasta la migración "contract") da membresía en el condominio #1:
        // se descarta cualquier otra y se deja solo la de este condominio.
        await em.query(
          `DELETE FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id <> $2`,
          [guardado.id, condominioId],
        );
        await em.query(
          `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
           VALUES ($1, $2, TRUE)
           ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET es_principal = TRUE, activo = TRUE`,
          [guardado.id, condominioId],
        );
        return this.sinPassword(guardado);
      });
    } catch (error: any) {
      if (error.code === '23505') {
        throw new ConflictException({
          statusCode: 409,
          message: 'El email o RUT ya se encuentra registrado.',
          error: 'Conflict',
        });
      }
      throw new InternalServerErrorException('Error interno al crear el usuario.');
    }
  }

  async findAll(condominioId: number): Promise<Usuario[]> {
    return this.consultaDelCondominio(condominioId)
      .andWhere('u.activo = TRUE')
      .orderBy('u.id', 'ASC')
      .getMany();
  }

  async findOne(id: number, condominioId: number): Promise<Usuario> {
    const usuario = await this.consultaDelCondominio(condominioId)
      .andWhere('u.id = :id', { id })
      .getOne();

    if (!usuario) {
      throw new NotFoundException({
        statusCode: 404,
        message: `Usuario con ID ${id} no encontrado.`,
      });
    }
    return usuario;
  }

  /** Perfil propio (GET /usuarios/me): por id del token, sin filtro de condominio. */
  async findSelf(id: number): Promise<Usuario> {
    const usuario = await this.usuariosRepo.findOne({
      where: { id },
      select: ['id', 'nombre', 'rut', 'email', 'rol', 'activo', 'fecha_creacion'],
    });
    if (!usuario) {
      throw new NotFoundException({ statusCode: 404, message: `Usuario con ID ${id} no encontrado.` });
    }
    return usuario;
  }

  /** Usuario activo por id (para revalidar el JWT en cada request). Global a propósito. */
  async findActivoById(id: number): Promise<Usuario | null> {
    return this.usuariosRepo.findOne({
      where: { id, activo: true },
      select: ['id', 'rol', 'activo', 'token_version'],
    });
  }

  /** Login: la identidad (email) es global en la plataforma, no pertenece a un condominio. */
  async findByEmail(email: string): Promise<Usuario | null> {
    return await this.usuariosRepo.findOne({
      where: { email },
      select: [
        'id',
        'nombre',
        'rut',
        'email',
        'password', // necesario para validación de login
        'rol',
        'activo',
        'token_version',
      ],
    });
  }

  async update(
    id: number,
    dto: UpdateUsuarioDto,
    condominioId: number,
    actorId?: number,
  ): Promise<Usuario> {
    // 404 si el usuario no es de este condominio
    await this.findOne(id, condominioId);

    // Un usuario con membresías en otros condominios es identidad compartida: el administrador de
    // este condominio no puede cambiarle correo, RUT, rol ni contraseña (afectaría a los otros).
    if (await this.tieneOtrosCondominios(id, condominioId)) {
      throw new ForbiddenException(
        'Este usuario también pertenece a otro condominio: sus datos de acceso no se pueden modificar desde aquí.',
      );
    }

    const usuario = await this.usuariosRepo.findOne({ where: { id } });
    if (!usuario) {
      throw new NotFoundException({ statusCode: 404, message: `Usuario con ID ${id} no encontrado.` });
    }

    if (actorId === id && dto.rol && dto.rol !== usuario.rol) {
      throw new BadRequestException('No puedes cambiar tu propio rol.');
    }

    const { password, ...resto } = dto;
    const cambiaRol = !!dto.rol && dto.rol !== usuario.rol;
    Object.assign(usuario, resto);
    if (password) {
      usuario.password = await bcrypt.hash(password, 10);
    }

    try {
      const guardado = await this.usuariosRepo.save(usuario);
      // Cambiar la clave o el rol cierra las sesiones abiertas de ese usuario.
      if (password || cambiaRol) {
        await this.usuariosRepo.increment({ id }, 'token_version', 1);
      }
      return this.sinPassword(guardado);
    } catch (error: any) {
      if (error.code === '23505') {
        throw new ConflictException({
          statusCode: 409,
          message: 'El email o RUT ya se encuentra registrado.',
          error: 'Conflict',
        });
      }
      throw new InternalServerErrorException('Error interno al actualizar el usuario.');
    }
  }

  /**
   * Baja lógica dentro del condominio: se desactiva SU membresía aquí. Solo si no le queda ninguna
   * otra membresía activa se desactiva el usuario completo (así no se le quita el acceso a otro
   * condominio donde sigue activo).
   */
  async remove(id: number, condominioId: number, actorId?: number): Promise<Usuario> {
    const usuario = await this.findOne(id, condominioId);
    if (actorId === id) {
      throw new BadRequestException('No puedes desactivar tu propio usuario.');
    }

    await this.dataSource.transaction(async (em) => {
      await em.query(
        `UPDATE usuario_condominio SET activo = FALSE WHERE usuario_id = $1 AND condominio_id = $2`,
        [id, condominioId],
      );
      const restantes = await em.query(
        `SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND activo = TRUE LIMIT 1`,
        [id],
      );
      if (restantes.length === 0) {
        await em.query(
          `UPDATE usuarios SET activo = FALSE, token_version = token_version + 1 WHERE id = $1`,
          [id],
        );
      }
    });

    return { ...usuario, activo: false };
  }

  async findGuardiaByUsuarioId(id_usuario: number): Promise<Guardia | null> {
    return this.guardiasRepo.findOne({
      where: { usuario: { id: id_usuario } },
      relations: ['usuario'],
    });
  }
}
