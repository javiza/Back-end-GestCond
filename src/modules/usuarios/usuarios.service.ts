import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  FindOptionsSelect,
  Raw,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { RolUsuario, Usuario } from './entities/usuarios.entity';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';
import { Guardia } from '../guardias/entities/guardia.entity';
import { sincronizarFicha, TipoFicha } from './ficha-sync';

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
  private consultaDelCondominio(
    condominioId: number,
  ): SelectQueryBuilder<Usuario> {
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
  private async tieneOtrosCondominios(
    usuarioId: number,
    condominioId: number,
  ): Promise<boolean> {
    const filas = await this.dataSource.query(
      `SELECT 1 FROM usuario_condominio
        WHERE usuario_id = $1 AND condominio_id <> $2 AND activo = TRUE LIMIT 1`,
      [usuarioId, condominioId],
    );
    return filas.length > 0;
  }

  /** Los locatarios y guardias necesitan además su ficha (residente o guardia) en el condominio. */
  private tipoFicha(rol: RolUsuario): TipoFicha | null {
    if (rol === RolUsuario.LOCATARIO) return 'locatario';
    if (rol === RolUsuario.GUARDIA) return 'guardia';
    return null;
  }

  /** Cuenta ya existente en la plataforma con ese RUT o correo (null si no hay ninguna). */
  private async buscarIdentidadExistente(
    rut: string,
    email: string,
  ): Promise<{
    id: number;
    rut: string;
    email: string;
    rol: RolUsuario;
    activo: boolean;
  } | null> {
    const filas = await this.dataSource.query(
      `SELECT id, rut, email, rol::text AS rol, activo FROM usuarios
        WHERE UPPER(rut) = UPPER($1) OR LOWER(email) = LOWER($2)`,
      [rut, email],
    );
    if (!filas.length) return null;
    const coincide =
      filas.length === 1 &&
      String(filas[0].rut).toUpperCase() === String(rut).toUpperCase() &&
      String(filas[0].email).toLowerCase() === String(email).toLowerCase();
    if (!coincide) {
      // el RUT o el correo pertenecen a cuentas distintas, o solo coincide uno de los dos
      throw new ConflictException({
        statusCode: 409,
        message:
          'El RUT o el correo ya pertenecen a una cuenta con otros datos. Para registrar a la misma persona usa su RUT y correo originales.',
        error: 'Conflict',
      });
    }
    return filas[0];
  }

  /**
   * Agrega a un dueño que ya existe en otro condominio. Solo locatarios: no cambia su contraseña ni
   * su rol, y no se puede usar para tomar una cuenta de administrador o guardia de otro condominio.
   */
  private async vincularIdentidadExistente(
    existente: {
      id: number;
      rut: string;
      email: string;
      rol: RolUsuario;
      activo: boolean;
    },
    rol: RolUsuario,
    idCasa: number | undefined,
    condominioId: number,
  ): Promise<Usuario> {
    if (
      existente.rol !== RolUsuario.LOCATARIO ||
      rol !== RolUsuario.LOCATARIO ||
      !existente.activo
    ) {
      throw new ConflictException({
        statusCode: 409,
        message:
          'El email o RUT ya se encuentra registrado con otro tipo de cuenta.',
        error: 'Conflict',
      });
    }
    const yaEsta = await this.dataSource.query(
      `SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id = $2 AND activo = TRUE`,
      [existente.id, condominioId],
    );
    if (yaEsta.length) {
      throw new ConflictException({
        statusCode: 409,
        message: 'Esta persona ya está registrada en tu condominio.',
        error: 'Conflict',
      });
    }
    try {
      await this.dataSource.transaction(async (em) => {
        await em.query(
          `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
           VALUES ($1, $2, FALSE)
           ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET activo = TRUE`,
          [existente.id, condominioId],
        );
        const u = (
          await em.query(
            `SELECT id, nombre, rut, email FROM usuarios WHERE id = $1`,
            [existente.id],
          )
        )[0];
        await sincronizarFicha(em, 'locatario', u, condominioId, {
          yaTeniaRol: false,
          idCasa,
        });
      });
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error.code === '23505') {
        throw new ConflictException({
          statusCode: 409,
          message: 'Esta persona ya está registrada en tu condominio.',
          error: 'Conflict',
        });
      }
      throw new InternalServerErrorException(
        'Error interno al crear el usuario.',
      );
    }
    const usuario = await this.usuariosRepo.findOne({
      where: { id: existente.id },
    });
    return this.sinPassword(usuario as Usuario);
  }

  /** Crea el usuario y su membresía en el condominio del administrador, en una sola transacción. */
  async create(dto: CreateUsuarioDto, condominioId: number): Promise<Usuario> {
    const { id_casa, ...datos } = dto;
    if (datos.rol === RolUsuario.LOCATARIO && !id_casa) {
      throw new BadRequestException('Debes seleccionar la casa del locatario.');
    }
    // La misma persona (mismo RUT y correo) puede ser dueña en varios condominios: se reutiliza su
    // cuenta y solo se le agrega la membresía y su ficha en este condominio.
    const existente = await this.buscarIdentidadExistente(
      datos.rut,
      datos.email,
    );
    if (existente) {
      return this.vincularIdentidadExistente(
        existente,
        datos.rol,
        id_casa,
        condominioId,
      );
    }
    const hashedPassword = await bcrypt.hash(datos.password, 10);
    try {
      return await this.dataSource.transaction(async (em) => {
        const guardado = await em.save(
          em.create(Usuario, { ...datos, password: hashedPassword }),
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
        const tipo = this.tipoFicha(datos.rol);
        if (tipo) {
          await sincronizarFicha(em, tipo, guardado, condominioId, {
            yaTeniaRol: false,
            idCasa: id_casa,
          });
        }
        return this.sinPassword(guardado);
      });
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error.code === '23505') {
        throw new ConflictException({
          statusCode: 409,
          message: 'El email o RUT ya se encuentra registrado.',
          error: 'Conflict',
        });
      }
      throw new InternalServerErrorException(
        'Error interno al crear el usuario.',
      );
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
      select: [
        'id',
        'nombre',
        'rut',
        'email',
        'rol',
        'activo',
        'fecha_creacion',
      ],
    });
    if (!usuario) {
      throw new NotFoundException({
        statusCode: 404,
        message: `Usuario con ID ${id} no encontrado.`,
      });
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

  /**
   * Login: la identidad (email) es global en la plataforma, no pertenece a un condominio.
   * No distingue mayúsculas: primero busca el correo exacto y, si no está, acepta la única
   * coincidencia ignorando mayúsculas (con dos o más no se adivina).
   */
  /** Usuario con lo necesario para emitir una sesión (token_version no se selecciona por defecto). */
  async findByIdParaSesion(id: number): Promise<Usuario | null> {
    return this.usuariosRepo.findOne({
      where: { id },
      select: {
        id: true,
        nombre: true,
        rut: true,
        email: true,
        rol: true,
        activo: true,
        token_version: true,
      },
    });
  }

  async findByEmail(email: string): Promise<Usuario | null> {
    const select: FindOptionsSelect<Usuario> = {
      id: true,
      nombre: true,
      rut: true,
      email: true,
      password: true, // necesario para validación de login
      rol: true,
      activo: true,
      token_version: true,
    };
    const exacto = await this.usuariosRepo.findOne({
      where: { email },
      select,
    });
    if (exacto) return exacto;
    const parecidos = await this.usuariosRepo.find({
      where: {
        email: Raw((columna) => `LOWER(${columna}) = LOWER(:email)`, { email }),
      },
      select,
      take: 2,
    });
    return parecidos.length === 1 ? parecidos[0] : null;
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
      throw new NotFoundException({
        statusCode: 404,
        message: `Usuario con ID ${id} no encontrado.`,
      });
    }

    if (actorId === id && dto.rol && dto.rol !== usuario.rol) {
      throw new BadRequestException('No puedes cambiar tu propio rol.');
    }

    const { password, id_casa, ...resto } = dto;
    const rolAnterior = usuario.rol;
    const cambiaRol = !!dto.rol && dto.rol !== rolAnterior;
    Object.assign(usuario, resto);
    if (password) {
      usuario.password = await bcrypt.hash(password, 10);
    }

    try {
      return await this.dataSource.transaction(async (em) => {
        const guardado = await em.save(Usuario, usuario);
        // Cambiar la clave o el rol cierra las sesiones abiertas de ese usuario.
        if (password || cambiaRol) {
          await em.increment(Usuario, { id }, 'token_version', 1);
        }
        // Si deja de ser guardia pierde el acceso como tal; si deja de ser locatario, se desvincula
        if (cambiaRol && rolAnterior === RolUsuario.GUARDIA) {
          await em.query(
            `UPDATE guardias SET activo = FALSE, id_usuario = NULL
              WHERE id_usuario = $1 AND condominio_id = $2`,
            [id, condominioId],
          );
        }
        if (cambiaRol && rolAnterior === RolUsuario.LOCATARIO) {
          await em.query(
            `UPDATE residentes SET id_usuario = NULL
              WHERE id_usuario = $1 AND condominio_id = $2`,
            [id, condominioId],
          );
        }
        const tipo = this.tipoFicha(guardado.rol);
        if (tipo) {
          await sincronizarFicha(em, tipo, guardado, condominioId, {
            yaTeniaRol: !cambiaRol,
            idCasa: id_casa,
          });
        }
        return this.sinPassword(guardado);
      });
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error.code === '23505') {
        throw new ConflictException({
          statusCode: 409,
          message: 'El email o RUT ya se encuentra registrado.',
          error: 'Conflict',
        });
      }
      throw new InternalServerErrorException(
        'Error interno al actualizar el usuario.',
      );
    }
  }

  /**
   * Baja lógica dentro del condominio: se desactiva SU membresía aquí. Solo si no le queda ninguna
   * otra membresía activa se desactiva el usuario completo (así no se le quita el acceso a otro
   * condominio donde sigue activo).
   */
  async remove(
    id: number,
    condominioId: number,
    actorId?: number,
  ): Promise<Usuario> {
    const usuario = await this.findOne(id, condominioId);
    if (actorId === id) {
      throw new BadRequestException('No puedes desactivar tu propio usuario.');
    }

    await this.dataSource.transaction(async (em) => {
      await em.query(
        `UPDATE usuario_condominio SET activo = FALSE WHERE usuario_id = $1 AND condominio_id = $2`,
        [id, condominioId],
      );
      if (usuario.rol === RolUsuario.GUARDIA) {
        await em.query(
          `UPDATE guardias SET activo = FALSE WHERE id_usuario = $1 AND condominio_id = $2`,
          [id, condominioId],
        );
      }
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
