import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  InternalServerErrorException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { ClientKafka } from '@nestjs/microservices';
import { AutorizacionQR } from './entities/autorizacion_qr.entity';
import {
  ActualizarAutorizacionDto,
  CrearAutorizacionDto,
  CrearVisitaTelefonicaDto,
  MAX_ACOMPANANTES_QR,
} from './dto/create-autorizacion_qr.dto';
import {
  AcompananteDto,
  ActualizarAcompananteDto,
} from './dto/acompanante.dto';
import { ValidarQRDto } from './dto/validar-qr.dto';
import { RolUsuario, Usuario } from '../usuarios/entities/usuarios.entity';
import { Topics } from '../../kafka/topics';
import { RegistrosIngresosService } from '../registros-ingreso/registros-ingreso.service';
import { esEmpresa } from '../../common/tenant/solo-personal';

/** Datos del usuario autenticado que el servicio necesita (salen del JWT, nunca del body). */
export interface UsuarioAuth {
  id: number;
  rol: string;
  id_guardia?: number | null;
}

export interface Acompanante {
  id: number;
  nombre: string;
  rut: string | null;
}

const normalizarRut = (rut?: string | null) =>
  rut ? rut.replace(/\./g, '').toUpperCase() : null;

/** Si solo se indica la hora de inicio, la llegada se espera dentro de estas horas. */
const HORAS_VENTANA_POR_DEFECTO = 3;
/**
 * Con cuánta anticipación se puede programar una visita. Un código válido para dentro de varios
 * días es un riesgo (se pierde, se comparte), así que se limita; configurable con
 * QR_MAX_ANTICIPACION_HORAS (por defecto 24).
 */
const MAX_ANTICIPACION_HORAS =
  Number(process.env.QR_MAX_ANTICIPACION_HORAS) || 24;
const ZONA_HORARIA = process.env.TZ_CONDOMINIO || 'America/Santiago';

/** Prefijo interno de las visitas anotadas por el guardia tras un aviso telefónico (sin QR). */
const PREFIJO_TELEFONICA = 'TEL-';
const esTelefonica = (codigo?: string | null) =>
  !!codigo?.startsWith(PREFIJO_TELEFONICA);

const textoHorario = (f: Date) =>
  new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA_HORARIA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(f);

type EstadoHorario = 'sin_horario' | 'antes' | 'dentro' | 'despues';

/** Dónde está "ahora" respecto del horario autorizado (sin horario = sin restricción). */
function estadoHorario(
  aut: Pick<AutorizacionQR, 'llegada_desde' | 'llegada_hasta'>,
  ahora: Date,
): { estado: EstadoHorario; mensaje: string | null } {
  if (!aut.llegada_desde || !aut.llegada_hasta) {
    return { estado: 'sin_horario', mensaje: null };
  }
  const desde = new Date(aut.llegada_desde);
  const hasta = new Date(aut.llegada_hasta);
  if (ahora < desde) {
    return {
      estado: 'antes',
      mensaje: `Todavía no es la hora: la visita está autorizada desde el ${textoHorario(desde)} hasta el ${textoHorario(hasta)}.`,
    };
  }
  if (ahora > hasta) {
    return {
      estado: 'despues',
      mensaje: `El horario autorizado ya terminó (${textoHorario(desde)} a ${textoHorario(hasta)}).`,
    };
  }
  return { estado: 'dentro', mensaje: null };
}

export type EstadoAutorizacion = 'ingreso' | 'pendiente' | 'no_ingreso';

const diaEnZona = (f: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA }).format(f); // YYYY-MM-DD

/**
 * Estado de un QR: 'ingreso' si el guardia lo usó; 'no_ingreso' si pasó el día de la visita
 * (el día en que terminaba su horario) y nadie ingresó; 'pendiente' en los demás casos.
 * Se calcula al consultar (no hay tareas programadas que puedan fallar). Sin horario no vence.
 */
export function estadoAutorizacion(
  aut: {
    usado?: boolean;
    llegada_desde?: Date | string | null;
    llegada_hasta?: Date | string | null;
  },
  ahora: Date = new Date(),
): EstadoAutorizacion {
  if (aut.usado) return 'ingreso';
  const fin = aut.llegada_hasta ?? aut.llegada_desde;
  if (fin && diaEnZona(new Date(fin)) < diaEnZona(ahora)) return 'no_ingreso';
  return 'pendiente';
}

/**
 * Horario de llegada: con inicio y sin fin se toman 3 horas; el fin debe ser posterior al inicio
 * y futuro (no tiene sentido un QR que ya venció).
 */
function resolverVentana(
  desdeTxt?: string | null,
  hastaTxt?: string | null,
): { desde: Date; hasta: Date } | null {
  if (!desdeTxt && !hastaTxt) return null;
  if (!desdeTxt) {
    throw new BadRequestException('Indica la fecha y hora de llegada.');
  }
  const desde = new Date(desdeTxt);
  const hasta = hastaTxt
    ? new Date(hastaTxt)
    : new Date(desde.getTime() + HORAS_VENTANA_POR_DEFECTO * 3_600_000);
  if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime())) {
    throw new BadRequestException('El horario de llegada no es válido.');
  }
  if (hasta <= desde) {
    throw new BadRequestException(
      'La hora límite debe ser posterior a la hora de llegada.',
    );
  }
  if (hasta.getTime() < Date.now()) {
    throw new BadRequestException('El horario de llegada ya terminó.');
  }
  if (desde.getTime() > Date.now() + MAX_ANTICIPACION_HORAS * 3_600_000) {
    throw new BadRequestException(
      `Solo se puede programar una visita con hasta ${MAX_ANTICIPACION_HORAS} horas de anticipación.`,
    );
  }
  return { desde, hasta };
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

    private readonly registros: RegistrosIngresosService,
  ) {}

  /** El usuario debe tener membresía activa en el condominio (la tabla usuarios no lleva condominio_id). */
  private async usuarioEnCondominio(
    idUsuario: number,
    condominioId: number,
  ): Promise<boolean> {
    const filas = await this.repo.query(
      `SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id = $2 AND activo = TRUE LIMIT 1`,
      [idUsuario, condominioId],
    );
    return filas.length > 0;
  }

  private async guardiaEnCondominio(
    idGuardia: number,
    condominioId: number,
  ): Promise<boolean> {
    const filas = await this.repo.query(
      `SELECT 1 FROM guardias WHERE id = $1 AND condominio_id = $2 LIMIT 1`,
      [idGuardia, condominioId],
    );
    return filas.length > 0;
  }

  /**
   * Guardia que escanea: si quien valida es un guardia se usa el de su token (no el del body);
   * si es administrador, el id_guardia del body debe ser de su condominio.
   */
  private async resolverGuardia(
    user: UsuarioAuth,
    idGuardiaBody: number | undefined,
    condominioId: number,
  ) {
    if (user.rol === (RolUsuario.GUARDIA as string)) {
      if (!user.id_guardia)
        throw new BadRequestException(
          'El usuario autenticado no está asociado a un guardia.',
        );
      return user.id_guardia;
    }
    if (idGuardiaBody === undefined || idGuardiaBody === null) return null;
    if (!(await this.guardiaEnCondominio(idGuardiaBody, condominioId))) {
      throw new BadRequestException(
        `El guardia ${idGuardiaBody} no existe en tu condominio`,
      );
    }
    return idGuardiaBody;
  }

  /** Casa del locatario (para el destino de la visita). Sin residente activo con casa devuelve null. */
  private async destinoDeLocatario(
    idUsuario: number,
    condominioId: number,
  ): Promise<string | null> {
    const filas = await this.repo.query(
      `SELECT c.direccion
         FROM residentes r
         JOIN casas c ON c.id = r.id_casa
        WHERE r.id_usuario = $1 AND r.condominio_id = $2 AND r.activo = TRUE
        LIMIT 1`,
      [idUsuario, condominioId],
    );
    return filas[0]?.direccion ?? null;
  }

  /** Código QR impredecible: 'QR-' + 10 caracteres hex en mayúscula (40 bits de entropía). */
  private generarCodigoQr(): string {
    return 'QR-' + randomBytes(5).toString('hex').toUpperCase();
  }

  /** Acompañantes de una autorización (solo filas válidas, ordenadas por creación). */
  private async acompanantesDe(
    idAutorizacion: number,
    condominioId: number,
  ): Promise<Acompanante[]> {
    const filas = await this.repo.query(
      `SELECT id, nombre, rut FROM autorizacion_qr_acompanantes
        WHERE autorizacion_id = $1 AND condominio_id = $2 ORDER BY id`,
      [idAutorizacion, condominioId],
    );
    return (filas ?? []).filter((f: any) => f?.nombre);
  }

  /** Agrega los acompañantes a un listado de autorizaciones con una sola consulta. */
  private async conAcompanantes<T extends { id: number }>(
    lista: T[],
    condominioId: number,
  ): Promise<
    (T & { acompanantes: Acompanante[]; estado: EstadoAutorizacion })[]
  > {
    if (!lista.length) return [];
    const filas: any[] =
      (await this.repo.query(
        `SELECT autorizacion_id, id, nombre, rut FROM autorizacion_qr_acompanantes
          WHERE condominio_id = $1 AND autorizacion_id = ANY($2::int[]) ORDER BY id`,
        [condominioId, lista.map((a) => a.id)],
      )) ?? [];
    const porAutorizacion = new Map<number, Acompanante[]>();
    for (const f of filas) {
      if (!f?.nombre) continue;
      const lst = porAutorizacion.get(f.autorizacion_id) ?? [];
      lst.push({ id: f.id, nombre: f.nombre, rut: f.rut ?? null });
      porAutorizacion.set(f.autorizacion_id, lst);
    }
    const ahora = new Date();
    return lista.map((a) => ({
      ...a,
      acompanantes: porAutorizacion.get(a.id) ?? [],
      estado: estadoAutorizacion(a as any, ahora),
    }));
  }

  /**
   * La autorización debe ser del condominio y, si quien consulta es un locatario, suya.
   * Una vez que el guardia la escaneó (usado) ya no se puede cambiar quién viene.
   */
  private async autorizacionEditable(
    idAutorizacion: number,
    user: UsuarioAuth,
    condominioId: number,
  ): Promise<AutorizacionQR> {
    const aut = await this.repo.findOne({
      where: { id: idAutorizacion, condominio_id: condominioId },
      relations: ['usuario'],
    });
    if (!aut) throw new NotFoundException('Autorización no encontrada.');
    if (
      user.rol === (RolUsuario.LOCATARIO as string) &&
      aut.usuario?.id !== user.id
    ) {
      throw new ForbiddenException(
        'No puedes modificar autorizaciones de otro usuario.',
      );
    }
    if (aut.usado) {
      throw new ConflictException(
        'Este código QR ya fue utilizado: no se pueden modificar sus visitas.',
      );
    }
    return aut;
  }

  /** Edita una autorización que aún no se usa (la actualización exige usado = false). */
  async actualizar(
    idAutorizacion: number,
    dto: ActualizarAutorizacionDto,
    user: UsuarioAuth,
    condominioId: number,
  ) {
    const actual = await this.autorizacionEditable(
      idAutorizacion,
      user,
      condominioId,
    );
    const cambios: Partial<AutorizacionQR> = {};
    if (dto.nombre_visita !== undefined)
      cambios.nombre_visita = dto.nombre_visita.trim();
    if (dto.rut !== undefined) cambios.rut = normalizarRut(dto.rut) || null;
    if (dto.motivo !== undefined) cambios.motivo = dto.motivo?.trim() || null;
    if (dto.tipo_visita !== undefined) cambios.tipo_visita = dto.tipo_visita;
    if (dto.tipo_vehiculo !== undefined)
      cambios.tipo_vehiculo = dto.tipo_vehiculo || null;
    if (dto.patente !== undefined)
      cambios.patente =
        dto.patente?.replace(/[^0-9a-zA-Z]/g, '').toUpperCase() || null;

    if (dto.llegada_desde !== undefined || dto.llegada_hasta !== undefined) {
      const ventana = resolverVentana(
        dto.llegada_desde ?? actual.llegada_desde?.toISOString(),
        dto.llegada_hasta,
      );
      cambios.llegada_desde = ventana?.desde ?? null;
      cambios.llegada_hasta = ventana?.hasta ?? null;
    }

    if (Object.keys(cambios).length) {
      const r = await this.repo.update(
        { id: idAutorizacion, condominio_id: condominioId, usado: false },
        cambios,
      );
      if (!r.affected) {
        throw new ConflictException(
          'Este código QR ya fue utilizado: no se puede modificar.',
        );
      }
    }

    const aut = await this.repo.findOne({
      where: { id: idAutorizacion, condominio_id: condominioId },
      relations: ['usuario'],
    });
    return (await this.conAcompanantes([aut!], condominioId))[0];
  }

  /**
   * Elimina una visita programada que no ha ingresado (pendiente o que no llegó). Una que el
   * guardia ya usó no se borra: es parte del historial de ingresos. Sus acompañantes se borran
   * con ella (ON DELETE CASCADE).
   */
  async eliminar(
    idAutorizacion: number,
    user: UsuarioAuth,
    condominioId: number,
  ): Promise<{ ok: true }> {
    await this.autorizacionEditable(idAutorizacion, user, condominioId);
    // El DELETE exige usado = false: si el guardia la escanea justo ahora, no se pierde el registro.
    const r = await this.repo.delete({
      id: idAutorizacion,
      condominio_id: condominioId,
      usado: false,
    });
    if (!r.affected) {
      throw new ConflictException(
        'Este código QR ya fue utilizado: no se puede eliminar.',
      );
    }
    this.logger.log(
      `AUTORIZACION_ELIMINADA (condominio ${condominioId}) → id ${idAutorizacion}`,
    );
    return { ok: true };
  }

  async agregarAcompanante(
    idAutorizacion: number,
    dto: AcompananteDto,
    user: UsuarioAuth,
    condominioId: number,
  ): Promise<Acompanante> {
    await this.autorizacionEditable(idAutorizacion, user, condominioId);
    // Un solo INSERT condicionado: respeta el tope y que el QR siga sin usar aunque
    // otra petición (o el guardia escaneando) llegue al mismo tiempo.
    const filas = await this.repo.query(
      `INSERT INTO autorizacion_qr_acompanantes (condominio_id, autorizacion_id, nombre, rut)
       SELECT $1::int, $2::int, $3::varchar, $4::varchar
        WHERE EXISTS (SELECT 1 FROM autorizacion_qr
                       WHERE id = $2 AND condominio_id = $1 AND usado = FALSE)
          AND (SELECT COUNT(*) FROM autorizacion_qr_acompanantes WHERE autorizacion_id = $2) < $5::int
       RETURNING id, nombre, rut`,
      [
        condominioId,
        idAutorizacion,
        dto.nombre.trim(),
        normalizarRut(dto.rut),
        MAX_ACOMPANANTES_QR,
      ],
    );
    if (!filas?.length) {
      throw new ConflictException(
        `No se pudo agregar: el código ya fue usado o ya tiene ${MAX_ACOMPANANTES_QR} acompañantes.`,
      );
    }
    return filas[0];
  }

  async actualizarAcompanante(
    idAutorizacion: number,
    idAcompanante: number,
    dto: ActualizarAcompananteDto,
    user: UsuarioAuth,
    condominioId: number,
  ): Promise<Acompanante> {
    await this.autorizacionEditable(idAutorizacion, user, condominioId);
    const nombre = dto.nombre?.trim();
    const filas = await this.repo.query(
      `UPDATE autorizacion_qr_acompanantes a
          SET nombre = COALESCE($4, a.nombre),
              rut    = CASE WHEN $5::boolean THEN $6 ELSE a.rut END
        WHERE a.id = $1 AND a.autorizacion_id = $2 AND a.condominio_id = $3
          AND EXISTS (SELECT 1 FROM autorizacion_qr q
                       WHERE q.id = $2 AND q.condominio_id = $3 AND q.usado = FALSE)
       RETURNING a.id, a.nombre, a.rut`,
      [
        idAcompanante,
        idAutorizacion,
        condominioId,
        nombre || null,
        dto.rut !== undefined,
        normalizarRut(dto.rut) || null,
      ],
    );
    if (!filas?.length)
      throw new NotFoundException('Acompañante no encontrado.');
    return filas[0];
  }

  async quitarAcompanante(
    idAutorizacion: number,
    idAcompanante: number,
    user: UsuarioAuth,
    condominioId: number,
  ): Promise<{ ok: true }> {
    await this.autorizacionEditable(idAutorizacion, user, condominioId);
    const filas = await this.repo.query(
      `DELETE FROM autorizacion_qr_acompanantes a
        WHERE a.id = $1 AND a.autorizacion_id = $2 AND a.condominio_id = $3
          AND EXISTS (SELECT 1 FROM autorizacion_qr q
                       WHERE q.id = $2 AND q.condominio_id = $3 AND q.usado = FALSE)
       RETURNING a.id`,
      [idAcompanante, idAutorizacion, condominioId],
    );
    if (!filas?.length)
      throw new NotFoundException('Acompañante no encontrado.');
    return { ok: true };
  }

  async crear(
    dto: CrearAutorizacionDto,
    user: UsuarioAuth,
    condominioId: number,
  ) {
    // Un locatario solo crea autorizaciones a su nombre; un administrador puede indicar otro usuario
    // pero solo de su propio condominio. Sin id_usuario se atribuye a quien la crea.
    let idUsuario = user.id;
    if (user.rol !== (RolUsuario.LOCATARIO as string) && dto.id_usuario) {
      if (!(await this.usuarioEnCondominio(dto.id_usuario, condominioId))) {
        throw new BadRequestException(
          `El usuario ${dto.id_usuario} no pertenece a tu condominio`,
        );
      }
      idUsuario = dto.id_usuario;
    }
    const usuario = await this.usuariosRepo.findOne({
      where: { id: idUsuario },
    });

    // El código lo genera el servidor (aleatorio criptográfico, no predecible).
    // Se acepta el del cliente solo por compatibilidad con versiones antiguas del front.
    const codigoQr = dto.codigo_qr ?? this.generarCodigoQr();

    // El destino de un locatario sale siempre de su casa (nunca del body).
    const lugarDestino =
      user.rol === (RolUsuario.LOCATARIO as string)
        ? await this.destinoDeLocatario(user.id, condominioId)
        : dto.lugar_destino?.trim() || null;

    const ventana = resolverVentana(dto.llegada_desde, dto.llegada_hasta);

    const entity = this.repo.create({
      llegada_desde: ventana?.desde ?? null,
      llegada_hasta: ventana?.hasta ?? null,
      codigo_qr: codigoQr,
      nombre_visita: dto.nombre_visita,
      motivo: dto.motivo ?? null,
      rut: dto.rut ? dto.rut.toUpperCase() : null,
      patente: dto.patente
        ? dto.patente.replace(/[^0-9a-zA-Z]/g, '').toUpperCase() || null
        : null,
      tipo_vehiculo: dto.tipo_vehiculo ?? null,
      tipo_visita: dto.tipo_visita ?? 'visita',
      lugar_destino: lugarDestino,
      usuario: usuario ?? null,
      condominio_id: condominioId,
    });

    let saved: AutorizacionQR;
    try {
      saved = await this.repo.save(entity);
    } catch (e: any) {
      if (e?.code === '23505')
        throw new ConflictException('Ese código QR ya existe');
      throw e;
    }

    // Las demás personas del vehículo van en un solo INSERT; si falla no queda un QR a medias.
    let acompanantes: Acompanante[] = [];
    if (dto.acompanantes?.length) {
      const valores: any[] = [condominioId, saved.id];
      const filasSql = dto.acompanantes.map((a, i) => {
        valores.push(a.nombre.trim(), normalizarRut(a.rut));
        return `($1, $2, $${3 + i * 2}, $${4 + i * 2})`;
      });
      try {
        acompanantes =
          (await this.repo.query(
            `INSERT INTO autorizacion_qr_acompanantes (condominio_id, autorizacion_id, nombre, rut)
             VALUES ${filasSql.join(', ')} RETURNING id, nombre, rut`,
            valores,
          )) ?? [];
      } catch (e) {
        await this.repo.delete({ id: saved.id, condominio_id: condominioId });
        throw e;
      }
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

    this.logger.log(
      `AUTORIZACION_CREADA (condominio ${condominioId}) → ${saved.codigo_qr}`,
    );
    return { ...saved, acompanantes };
  }

  // Autorizaciones QR del condominio
  async findAll(condominioId: number): Promise<AutorizacionQR[]> {
    const lista = await this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['usuario'],
      order: { fecha_hora: 'DESC' },
    });
    return this.conAcompanantes(lista, condominioId);
  }

  // Autorizaciones QR de un usuario del condominio
  async findByUsuario(
    id_usuario: number,
    condominioId: number,
  ): Promise<AutorizacionQR[]> {
    if (!(await this.usuarioEnCondominio(id_usuario, condominioId))) {
      throw new NotFoundException(
        `No se encontró el usuario con ID ${id_usuario}`,
      );
    }

    const lista = await this.repo.find({
      where: { usuario: { id: id_usuario }, condominio_id: condominioId },
      relations: ['usuario'],
      order: { fecha_hora: 'DESC' },
    });
    return this.conAcompanantes(lista, condominioId);
  }

  /**
   * Muestra al guardia a quién corresponde un QR SIN usarlo: la visita principal, todas las personas
   * que vienen con ella y si el horario autorizado permite el ingreso ahora. El ingreso solo se
   * registra cuando el guardia confirma (validarQR).
   */
  async consultarQR(codigoQr: string, condominioId: number) {
    const aut = await this.repo.findOne({
      where: { codigo_qr: codigoQr, condominio_id: condominioId },
      relations: ['usuario'],
    });
    if (!aut) throw new NotFoundException('Código QR inválido o inexistente');

    const acompanantes = await this.acompanantesDe(aut.id, condominioId);
    const horario = estadoHorario(aut, new Date());
    const puedeIngresar = !aut.usado && horario.mensaje === null;
    return {
      autorizacion_id: aut.id,
      codigo_qr: aut.codigo_qr,
      nombre_visita: aut.nombre_visita,
      motivo: aut.motivo,
      tipo_visita: aut.tipo_visita,
      rut: aut.rut ?? null,
      patente: aut.patente ?? null,
      tipo_vehiculo: aut.tipo_vehiculo ?? null,
      lugar_destino: aut.lugar_destino ?? null,
      autorizado_por: aut.usuario?.nombre ?? null,
      llegada_desde: aut.llegada_desde ?? null,
      llegada_hasta: aut.llegada_hasta ?? null,
      estado_horario: horario.estado,
      estado: estadoAutorizacion(aut),
      usado: aut.usado,
      puede_ingresar: puedeIngresar,
      aviso: aut.usado ? 'El código QR ya fue utilizado.' : horario.mensaje,
      total_personas: 1 + acompanantes.length,
      acompanantes,
    };
  }

  /** Visitas con QR sin usar que se esperan hoy (día del condominio), por hora prevista. */
  /** Un guardia sin turno iniciado no ve las visitas esperadas ni las autorizaciones. */
  exigirTurnoSiEsGuardia(user: any, cid: number) {
    return this.registros.exigirTurnoSiEsGuardia(user, cid);
  }

  async programadasHoy(condominioId: number) {
    const filas: any[] = await this.repo.query(
      `SELECT q.id, q.nombre_visita, q.tipo_visita, q.lugar_destino, q.patente, q.tipo_vehiculo,
              q.llegada_desde, q.llegada_hasta,
              CASE WHEN q.codigo_qr LIKE 'TEL-%' THEN q.motivo ELSE u.nombre END AS autorizado_por,
              q.codigo_qr LIKE 'TEL-%' AS telefonica,
              1 + (SELECT COUNT(*) FROM autorizacion_qr_acompanantes a WHERE a.autorizacion_id = q.id)::int AS total_personas
         FROM autorizacion_qr q
         LEFT JOIN usuarios u ON u.id = q.id_usuario
        WHERE q.condominio_id = $1
          AND q.usado = FALSE
          AND q.llegada_desde IS NOT NULL
          AND (q.llegada_desde AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
        ORDER BY q.llegada_desde ASC`,
      [condominioId, ZONA_HORARIA],
    );
    const ahora = new Date();
    return filas.map((f) => ({
      ...f,
      estado_horario: estadoHorario(f, ahora).estado,
    }));
  }

  private async exigirModoEmpresa(condominioId: number) {
    if (!(await esEmpresa(this.repo, condominioId))) {
      throw new ForbiddenException(
        'Esta función solo está disponible en modo empresa.',
      );
    }
  }

  /** Visita avisada por teléfono: la anota el guardia y no se entrega ningún QR. */
  async programarTelefonica(
    dto: CrearVisitaTelefonicaDto,
    user: UsuarioAuth,
    condominioId: number,
  ) {
    await this.exigirModoEmpresa(condominioId);
    await this.exigirTurnoSiEsGuardia(user, condominioId);
    const { coordinado_con, ...datos } = dto;
    return this.crear(
      {
        ...datos,
        motivo: coordinado_con.trim(),
        codigo_qr:
          PREFIJO_TELEFONICA + randomBytes(8).toString('hex').toUpperCase(),
      },
      user,
      condominioId,
    );
  }

  /** El guardia confirma desde la lista que la persona llegó (sin escanear). */
  async confirmarLlegada(
    id: number,
    user: UsuarioAuth,
    condominioId: number,
    claveEnvio?: string,
  ) {
    await this.exigirModoEmpresa(condominioId);
    const aut = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!aut) throw new NotFoundException('Visita no encontrada.');
    if (estadoAutorizacion(aut) === 'no_ingreso') {
      throw new BadRequestException('Esta visita era para un día anterior.');
    }
    return this.validarQR(
      { codigo_qr: aut.codigo_qr, clave_envio: claveEnvio },
      user,
      condominioId,
    );
  }

  /** Quita una visita telefónica que aún no llega (se canceló o se anotó mal). */
  async quitarTelefonica(id: number, user: UsuarioAuth, condominioId: number) {
    await this.exigirModoEmpresa(condominioId);
    await this.exigirTurnoSiEsGuardia(user, condominioId);
    const aut = await this.autorizacionEditable(id, user, condominioId);
    if (!esTelefonica(aut.codigo_qr)) {
      throw new ForbiddenException(
        'Solo puedes quitar visitas anotadas por teléfono.',
      );
    }
    return this.eliminar(id, user, condominioId);
  }

  /**
   * Valida un QR escaneado. Solo reconoce QR del condominio de quien escanea y lo marca como usado
   * con un UPDATE atómico (dos guardias escaneando a la vez ya no pueden validar el mismo código).
   */
  async validarQR(dto: ValidarQRDto, user: UsuarioAuth, condominioId: number) {
    const idGuardia = await this.resolverGuardia(
      user,
      dto.id_guardia,
      condominioId,
    );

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
      this.logger.warn(
        `AUTORIZACION_RECHAZADA (condominio ${condominioId}) → ${dto.codigo_qr}`,
      );
      throw new NotFoundException('Código QR inválido o inexistente');
    }

    // El ingreso se guarda con el guardia que lo confirma: sin guardia no se podría registrar.
    if (!idGuardia) {
      throw new BadRequestException(
        'Indica el guardia que registra el ingreso (id_guardia).',
      );
    }

    // Reintento de un ingreso que sí se guardó (no llegó la respuesta): se confirma sin repetirlo
    const repetido = dto.clave_envio
      ? await this.registros.porClaveEnvio(dto.clave_envio, condominioId)
      : null;
    if (repetido && repetido.autorizacionQR?.id === autorizacion.id) {
      return {
        ok: true,
        message: 'El ingreso ya estaba registrado.',
        autorizacion_id: autorizacion.id,
        nombre_visita: autorizacion.nombre_visita,
        ingresos_registrados:
          1 + (await this.acompanantesDe(autorizacion.id, condominioId)).length,
      };
    }

    // Sin turno en curso del guardia no se confirma ningún ingreso.
    await this.registros.exigirTurnoActivo(idGuardia, condominioId);

    const ahora = new Date();
    // En las telefónicas la hora es solo estimada: basta con que sea el día.
    const fueraDeHorario = esTelefonica(autorizacion.codigo_qr)
      ? null
      : estadoHorario(autorizacion, ahora).mensaje;
    if (fueraDeHorario) {
      this.kafka.emit(Topics.AUTORIZACION_RECHAZADA, {
        condominio_id: condominioId,
        codigo_qr: dto.codigo_qr,
        motivo: 'Fuera del horario autorizado',
        fecha_hora: ahora.toISOString(),
        id_guardia: idGuardia,
      });
      this.logger.warn(
        `AUTORIZACION_RECHAZADA (fuera de horario, condominio ${condominioId}) → ${dto.codigo_qr}`,
      );
      throw new BadRequestException(fueraDeHorario);
    }

    const marcado = await this.repo.update(
      { id: autorizacion.id, condominio_id: condominioId, usado: false },
      { usado: true },
    );
    if (!marcado.affected) {
      this.kafka.emit(Topics.AUTORIZACION_RECHAZADA, {
        condominio_id: condominioId,
        codigo_qr: dto.codigo_qr,
        motivo: 'El código QR ya fue utilizado previamente',
        fecha_hora: new Date().toISOString(),
        id_guardia: idGuardia,
      });
      this.logger.warn(
        `AUTORIZACION_RECHAZADA (reuso, condominio ${condominioId}) → ${dto.codigo_qr}`,
      );
      throw new ConflictException('El código QR ya fue utilizado.');
    }

    // Se leen DESPUÉS de marcar el QR como usado: desde ese instante ya no se pueden agregar más.
    const acompanantes = await this.acompanantesDe(
      autorizacion.id,
      condominioId,
    );

    // El ingreso se guarda AQUÍ, al confirmar (antes dependía de un consumidor de Kafka que no corre).
    // Si no se pudiera guardar, el código vuelve a quedar sin usar para reintentar.
    let ingresos: Awaited<
      ReturnType<RegistrosIngresosService['registrarIngresoQr']>
    >;
    try {
      ingresos = await this.registros.registrarIngresoQr(
        {
          idGuardia,
          idAutorizacion: autorizacion.id,
          claveEnvio: dto.clave_envio,
          tipoVisita: dto.tipo_visita ?? autorizacion.tipo_visita ?? 'visita',
          autorizadoPor: esTelefonica(autorizacion.codigo_qr)
            ? (autorizacion.motivo ?? null)
            : (autorizacion.usuario?.nombre ?? null),
          lugarDestino: autorizacion.lugar_destino ?? null,
          patente: dto.patente ?? autorizacion.patente ?? null,
          tipoVehiculo: dto.tipo_vehiculo ?? autorizacion.tipo_vehiculo ?? null,
          personas: [
            {
              nombre: dto.nombre ?? autorizacion.nombre_visita,
              rut: dto.rut ?? autorizacion.rut ?? null,
            },
            ...acompanantes.map((a) => ({ nombre: a.nombre, rut: a.rut })),
          ],
        },
        condominioId,
      );
    } catch (e: any) {
      await this.repo.update(
        { id: autorizacion.id, condominio_id: condominioId },
        { usado: false },
      );
      this.logger.error(
        `No se pudo registrar el ingreso del QR ${autorizacion.codigo_qr}: ${e?.message}`,
      );
      throw new InternalServerErrorException(
        'No se pudo registrar el ingreso. El código sigue sin usar: intenta de nuevo.',
      );
    }

    this.kafka.emit(Topics.AUTORIZACION_VALIDADA, {
      condominio_id: condominioId,
      id_autorizacion_qr: autorizacion.id,
      codigo_qr: autorizacion.codigo_qr,
      nombre_visita: autorizacion.nombre_visita,
      // Los datos de la autorización (los que cargó el locatario) completan lo que el guardia no envía.
      tipo_visita: dto.tipo_visita ?? autorizacion.tipo_visita ?? 'visita',
      nombre: dto.nombre ?? autorizacion.nombre_visita,
      rut: dto.rut ?? autorizacion.rut ?? null,
      patente: dto.patente ?? autorizacion.patente ?? null,
      tipo_vehiculo: dto.tipo_vehiculo ?? autorizacion.tipo_vehiculo ?? null,
      lugar_destino: autorizacion.lugar_destino ?? null,
      autorizado_por: autorizacion.usuario?.nombre ?? 'N/D',
      acompanantes: acompanantes.map((a) => ({ nombre: a.nombre, rut: a.rut })),
      id_guardia: idGuardia,
      fecha_hora_ingreso: new Date().toISOString(),
    });

    this.logger.log(
      `AUTORIZACION_VALIDADA (condominio ${condominioId}) → ${autorizacion.codigo_qr}`,
    );

    return {
      ok: true,
      message: 'Autorización válida. Código QR marcado como usado.',
      autorizacion_id: autorizacion.id,
      codigo_qr: autorizacion.codigo_qr,
      nombre_visita: autorizacion.nombre_visita,
      motivo: autorizacion.motivo,
      fecha_hora: autorizacion.fecha_hora,
      tipo_visita: autorizacion.tipo_visita,
      rut: autorizacion.rut ?? null,
      patente: autorizacion.patente ?? null,
      tipo_vehiculo: autorizacion.tipo_vehiculo ?? null,
      lugar_destino: autorizacion.lugar_destino ?? null,
      autorizado_por: autorizacion.usuario?.nombre ?? null,
      llegada_desde: autorizacion.llegada_desde ?? null,
      llegada_hasta: autorizacion.llegada_hasta ?? null,
      acompanantes,
      ingresos_registrados: ingresos.length,
    };
  }
}
