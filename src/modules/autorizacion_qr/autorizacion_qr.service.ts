import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientKafka } from '@nestjs/microservices';
import { AutorizacionQR } from './autorizacion_qr.entity';
import { CrearAutorizacionDto } from './dto/create-autorizacion_qr.dto';
import { ValidarQRDto } from './dto/validar-qr.dto';
import { RolUsuario, Usuario } from '../usuarios/usuarios.entity';
import { Topics } from '../../kafka/topics';

/** Datos del usuario autenticado que el servicio necesita (salen del JWT, nunca del body). */
export interface UsuarioAuth {
  id: number;
  rol: string;
  id_guardia?: number | null;
}

@Injectable()
export class AutorizacionQRService {
  private readonly logger = new Logger(AutorizacionQRService.name);

  constructor(
    @InjectRepository(AutorizacionQR)
    private readonly repo: Repository<AutorizacionQR>,

    @InjectRepository(Usuario)
    private readonly usuariosRepo: Repository<Usuario>,

    @Inject('KAFKA_SERVICE')
    private readonly kafka: ClientKafka,
  ) {}

  /** El usuario debe tener membresía activa en el condominio (la tabla usuarios no lleva condominio_id). */
  private async usuarioEnCondominio(idUsuario: number, condominioId: number): Promise<boolean> {
    const filas = await this.repo.query(
      `SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id = $2 AND activo = TRUE LIMIT 1`,
      [idUsuario, condominioId],
    );
    return filas.length > 0;
  }

  private async guardiaEnCondominio(idGuardia: number, condominioId: number): Promise<boolean> {
    const filas = await this.repo.query(`SELECT 1 FROM guardias WHERE id = $1 AND condominio_id = $2 LIMIT 1`, [
      idGuardia,
      condominioId,
    ]);
    return filas.length > 0;
  }

  /**
   * Guardia que escanea: si quien valida es un guardia se usa el de su token (no el del body);
   * si es administrador, el id_guardia del body debe ser de su condominio.
   */
  private async resolverGuardia(user: UsuarioAuth, idGuardiaBody: number | undefined, condominioId: number) {
    if (user.rol === RolUsuario.GUARDIA) {
      if (!user.id_guardia) throw new BadRequestException('El usuario autenticado no está asociado a un guardia.');
      return user.id_guardia;
    }
    if (idGuardiaBody === undefined || idGuardiaBody === null) return null;
    if (!(await this.guardiaEnCondominio(idGuardiaBody, condominioId))) {
      throw new BadRequestException(`El guardia ${idGuardiaBody} no existe en tu condominio`);
    }
    return idGuardiaBody;
  }

  async crear(dto: CrearAutorizacionDto, user: UsuarioAuth, condominioId: number) {
    // Un locatario solo crea autorizaciones a su nombre; un administrador puede indicar otro usuario
    // pero solo de su propio condominio. Sin id_usuario se atribuye a quien la crea.
    let idUsuario = user.id;
    if (user.rol !== RolUsuario.LOCATARIO && dto.id_usuario) {
      if (!(await this.usuarioEnCondominio(dto.id_usuario, condominioId))) {
        throw new BadRequestException(`El usuario ${dto.id_usuario} no pertenece a tu condominio`);
      }
      idUsuario = dto.id_usuario;
    }
    const usuario = await this.usuariosRepo.findOne({ where: { id: idUsuario } });

    const entity = this.repo.create({
      codigo_qr: dto.codigo_qr,
      nombre_visita: dto.nombre_visita,
      motivo: dto.motivo ?? null,
      usuario: usuario ?? null,
      condominio_id: condominioId,
    });

    let saved: AutorizacionQR;
    try {
      saved = await this.repo.save(entity);
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('Ese código QR ya existe');
      throw e;
    }

    this.kafka.emit(Topics.AUTORIZACION_CREADA, {
      condominio_id: condominioId,
      id_autorizacion: saved.id,
      codigo_qr: saved.codigo_qr,
      nombre_visita: saved.nombre_visita,
      motivo: saved.motivo,
      id_usuario: usuario?.id ?? null,
      fecha_hora: saved.fecha_hora,
    });

    this.logger.log(`AUTORIZACION_CREADA (condominio ${condominioId}) → ${saved.codigo_qr}`);
    return saved;
  }

  // Autorizaciones QR del condominio
  async findAll(condominioId: number): Promise<AutorizacionQR[]> {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['usuario'],
      order: { fecha_hora: 'DESC' },
    });
  }

  // Autorizaciones QR de un usuario del condominio
  async findByUsuario(id_usuario: number, condominioId: number): Promise<AutorizacionQR[]> {
    if (!(await this.usuarioEnCondominio(id_usuario, condominioId))) {
      throw new NotFoundException(`No se encontró el usuario con ID ${id_usuario}`);
    }

    return this.repo.find({
      where: { usuario: { id: id_usuario }, condominio_id: condominioId },
      relations: ['usuario'],
      order: { fecha_hora: 'DESC' },
    });
  }

  /**
   * Valida un QR escaneado. Solo reconoce QR del condominio de quien escanea y lo marca como usado
   * con un UPDATE atómico (dos guardias escaneando a la vez ya no pueden validar el mismo código).
   */
  async validarQR(dto: ValidarQRDto, user: UsuarioAuth, condominioId: number) {
    const idGuardia = await this.resolverGuardia(user, dto.id_guardia, condominioId);

    const autorizacion = await this.repo.findOne({
      where: { codigo_qr: dto.codigo_qr, condominio_id: condominioId },
      relations: ['usuario'],
    });

    if (!autorizacion) {
      this.kafka.emit(Topics.AUTORIZACION_RECHAZADA, {
        condominio_id: condominioId,
        codigo_qr: dto.codigo_qr,
        motivo: 'Código QR inexistente o expirado',
        fecha_hora: new Date().toISOString(),
        id_guardia: idGuardia,
      });
      this.logger.warn(`AUTORIZACION_RECHAZADA (condominio ${condominioId}) → ${dto.codigo_qr}`);
      throw new NotFoundException('Código QR inválido o inexistente');
    }

    const marcado = await this.repo.update({ id: autorizacion.id, condominio_id: condominioId, usado: false }, { usado: true });
    if (!marcado.affected) {
      this.kafka.emit(Topics.AUTORIZACION_RECHAZADA, {
        condominio_id: condominioId,
        codigo_qr: dto.codigo_qr,
        motivo: 'El código QR ya fue utilizado previamente',
        fecha_hora: new Date().toISOString(),
        id_guardia: idGuardia,
      });
      this.logger.warn(`AUTORIZACION_RECHAZADA (reuso, condominio ${condominioId}) → ${dto.codigo_qr}`);
      throw new NotFoundException('El código QR ya fue utilizado.');
    }

    this.kafka.emit(Topics.AUTORIZACION_VALIDADA, {
      condominio_id: condominioId,
      id_autorizacion_qr: autorizacion.id,
      codigo_qr: autorizacion.codigo_qr,
      nombre_visita: autorizacion.nombre_visita,
      tipo_visita: dto.tipo_visita ?? 'visita',
      nombre: dto.nombre ?? autorizacion.nombre_visita,
      rut: dto.rut ?? null,
      patente: dto.patente ?? null,
      tipo_vehiculo: dto.tipo_vehiculo ?? null,
      autorizado_por: autorizacion.usuario?.nombre ?? 'N/D',
      id_guardia: idGuardia,
      fecha_hora_ingreso: new Date().toISOString(),
    });

    this.logger.log(`AUTORIZACION_VALIDADA (condominio ${condominioId}) → ${autorizacion.codigo_qr}`);

    return {
      ok: true,
      message: 'Autorización válida. Código QR marcado como usado.',
      autorizacion_id: autorizacion.id,
      codigo_qr: autorizacion.codigo_qr,
      nombre_visita: autorizacion.nombre_visita,
      motivo: autorizacion.motivo,
      fecha_hora: autorizacion.fecha_hora,
    };
  }
}
