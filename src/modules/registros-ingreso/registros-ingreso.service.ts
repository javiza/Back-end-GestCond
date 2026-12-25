import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
  HttpException,
  ForbiddenException,
  OnModuleInit,
} from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { RegistroIngreso } from './entities/registro-ingreso.entity';
import { CreateRegistroIngresoDto } from './dto/create-registro_ingreso.dto';
import { UpdateRegistroIngresoDto } from './dto/update-registro-ingreso.dto';
import { Guardia } from '../guardias/entities/guardia.entity';
import { Turno } from '../turnos/entities/turno.entity';
import { RegistrosGateway } from './registros.gateway';
import { KAFKA_SERVICE } from '../../kafka/kafka.module';
import { Topics } from '../../kafka/topics';
import { turnoComoRondero } from '../turnos/guardia-ronda';
import { AcompananteDto } from '../autorizacion_qr/dto/acompanante.dto';
import { MAX_ACOMPANANTES_QR } from '../autorizacion_qr/dto/create-autorizacion_qr.dto';
import { conPorteria } from './porteria.util';

/** RUT sin puntos y en mayúscula; si no tiene formato válido se descarta (es un dato opcional). */
function limpiarRut(rut?: string | null): string | null {
  if (!rut) return null;
  const r = rut
    .replace(/\./g, '')
    .replace(/[^0-9kK-]/g, '')
    .toUpperCase();
  return /^[0-9]{7,8}-[0-9K]$/.test(r) ? r : null;
}

/** Plazo máximo para enviar un ingreso anotado sin conexión. */
const MAX_ATRASO_MS = 24 * 60 * 60 * 1000;

/** La base guarda la hora local de Chile. */
function horaChile(fecha: Date): Date {
  return new Date(
    fecha
      .toLocaleString('sv-SE', { timeZone: 'America/Santiago' })
      .replace(' ', 'T'),
  );
}

/** Hora declarada por el equipo del guardia; se tolera un reloj adelantado hasta 5 minutos. */
function horaSinConexion(iso?: string): Date | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  const ahora = Date.now();
  if (!(t >= ahora - MAX_ATRASO_MS && t <= ahora + 5 * 60_000)) {
    throw new BadRequestException(
      'El ingreso sin conexión tiene más de 24 horas o la hora del equipo está mal.',
    );
  }
  return horaChile(new Date(Math.min(t, ahora)));
}

@Injectable()
export class RegistrosIngresosService implements OnModuleInit {
  private readonly logger = new Logger(RegistrosIngresosService.name);

  private deliveriesInterval?: ReturnType<typeof setInterval>;
  private verificandoDeliveries = false;

  constructor(
    @InjectRepository(RegistroIngreso)
    private readonly repo: Repository<RegistroIngreso>,

    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,

    @InjectRepository(Turno)
    private readonly turnosRepo: Repository<Turno>,

    private readonly gateway: RegistrosGateway,

    @Inject(KAFKA_SERVICE)
    private readonly kafka: ClientKafka,
  ) {}

  // Publica el ingreso para que Spark lo agregue en tiempo real.
  // Sin datos personales (nombre/RUT): el análisis solo necesita tipo de visita, hora y condominio.
  // condominio_id es obligatorio: Spark agrupa por condominio y descarta los eventos que no lo traen.
  // Si Kafka falla, el registro ya está guardado: solo se deja una advertencia en el log.
  private publicarIngreso(r: RegistroIngreso) {
    try {
      this.kafka
        .emit(Topics.INGRESO_REGISTRADO, {
          id: r.id,
          condominio_id: r.condominio_id,
          tipo_visita: r.tipoVisita,
          autorizado_por: r.autorizadoPor,
          lugar_destino: r.lugarDestino,
          patente: r.patente ?? null,
          tipo_vehiculo: r.tipoVehiculo ?? null,
          id_guardia: r.guardia?.id ?? null,
          id_autorizacion_qr: r.autorizacionQR?.id ?? null,
          fecha_hora_ingreso: new Date(r.fechaHoraIngreso).toISOString(),
        })
        .subscribe({
          error: (e) =>
            this.logger.warn(
              `No se pudo publicar INGRESO_REGISTRADO (id=${r.id}): ${e?.message}`,
            ),
        });
    } catch (e: any) {
      this.logger.warn(
        `No se pudo publicar INGRESO_REGISTRADO (id=${r.id}): ${e?.message}`,
      );
    }
  }

  onModuleInit() {
    this.deliveriesInterval = setInterval(() => {
      void this.verificarDeliveriesPendientes().catch((e) => {
        this.logger.warn(
          `No se pudieron verificar deliveries pendientes: ${e?.message}`,
        );
      });
    }, 60000);
  }

  onModuleDestroy() {
    if (this.deliveriesInterval) {
      clearInterval(this.deliveriesInterval);
      this.deliveriesInterval = undefined;
    }
  }

  async verificarDeliveriesPendientes() {
    if (this.verificandoDeliveries) return;

    if (!this.repo.manager.connection.isInitialized) {
      return;
    }

    this.verificandoDeliveries = true;

    try {
      const registros = await this.repo.find({
        where: {
          tipoVisita: 'delivery',
          alertaDelivery: false,
          fechaHoraSalida: IsNull(),
          idRegistroPrincipal: IsNull(),
        },
      });

      for (const r of registros) {
        const minutos =
          (Date.now() - new Date(r.fechaHoraIngreso).getTime()) / 1000 / 60;

        if (minutos >= 20) {
          r.alertaDelivery = true;

          await this.repo.save(r);
          this.gateway.emitirAlertaDelivery(r);
        }
      }
    } finally {
      this.verificandoDeliveries = false;
    }
  }

  async findAll(
    condominioId: number,
    limite?: number,
  ): Promise<RegistroIngreso[]> {
    try {
      const registros = await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['autorizacionQR', 'guardia'],
        order: { fechaHoraIngreso: 'DESC' },
        take: limite,
      });
      return await conPorteria(this.repo, registros, condominioId);
    } catch {
      throw new InternalServerErrorException(
        'Error al obtener los registros de ingreso.',
      );
    }
  }

  async findOne(id: number, condominioId: number): Promise<RegistroIngreso> {
    const registro = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['autorizacionQR', 'guardia'],
    });

    if (!registro)
      throw new NotFoundException(`Registro con ID ${id} no encontrado.`);
    return registro;
  }

  /** Sin turno en curso del guardia no se registra nada: se devuelve ese turno o se rechaza. */
  /**
   * Los guardias solo ven información sensible (registros, visitas esperadas) con un turno iniciado.
   * El administrador no tiene turnos: no se le exige.
   */
  async exigirTurnoSiEsGuardia(
    user: { rol?: string; id_guardia?: number | null } | undefined,
    condominioId: number,
  ): Promise<void> {
    if (user?.rol !== 'guardia') return;
    await this.exigirTurnoActivo(user.id_guardia, condominioId);
  }

  /** Consultar los ingresos: el guardia a cargo o el guardia de ronda de un turno en curso. */
  async exigirTurnoParaConsultar(
    user: { rol?: string; id_guardia?: number | null } | undefined,
    condominioId: number,
  ): Promise<void> {
    if (
      user?.rol === 'guardia' &&
      user.id_guardia &&
      (await turnoComoRondero(this.repo, user.id_guardia, condominioId))
    ) {
      return;
    }
    await this.exigirTurnoSiEsGuardia(user, condominioId);
  }

  async exigirTurnoActivo(
    idGuardia: number | null | undefined,
    condominioId: number,
  ): Promise<Turno> {
    if (!idGuardia) {
      throw new BadRequestException(
        'El usuario autenticado no está asociado a un guardia.',
      );
    }
    const turno = await this.turnosRepo.findOne({
      where: {
        observacion_termino: IsNull(),
        id_guardia: idGuardia,
        condominio_id: condominioId,
      },
      relations: ['guardia'],
      order: { fecha_hora_inicio: 'DESC' },
    });
    if (!turno || !turno.guardia) {
      throw new BadRequestException(
        'No hay un turno activo para registrar ingresos. Inicia tu turno primero.',
      );
    }
    return turno;
  }

  /**
   * Portería donde queda el registro: la del turno abierto del guardia y, si el turno no tiene
   * (o no hay), la que el administrador le asignó. Es un dato opcional: ante cualquier problema
   * se guarda sin portería y el registro nunca falla por esto.
   */
  private async porteriaDelGuardia(
    idGuardia: number,
    condominioId: number,
  ): Promise<number | null> {
    try {
      const filas = await this.repo.query(
        `SELECT COALESCE(
                  (SELECT t.id_porteria FROM turnos t
                    WHERE t.condominio_id = $2 AND t.id_guardia = $1 AND t.observacion_termino IS NULL
                    ORDER BY t.id DESC LIMIT 1),
                  (SELECT g.id_porteria FROM guardias g WHERE g.id = $1 AND g.condominio_id = $2)
                ) AS id`,
        [idGuardia, condominioId],
      );
      return filas?.[0]?.id ?? null;
    } catch {
      return null;
    }
  }

  /** Registro que ya se guardó con esta clave de envío (reintento del mismo ingreso). */
  async porClaveEnvio(
    clave: string | undefined,
    condominioId: number,
  ): Promise<RegistroIngreso | null> {
    if (!clave) return null;
    return this.repo.findOne({
      where: { claveEnvio: clave, condominio_id: condominioId },
      relations: ['guardia', 'autorizacionQR'],
    });
  }

  async create(
    dto: CreateRegistroIngresoDto,
    idGuardia: number | null,
    condominioId: number,
    opts?: { viaSolicitud?: boolean },
  ): Promise<RegistroIngreso> {
    if (!idGuardia) {
      throw new BadRequestException(
        'El usuario autenticado no está asociado a un guardia.',
      );
    }
    const repetido = await this.porClaveEnvio(dto.clave_envio, condominioId);
    if (repetido) return repetido;
    // Procedimiento de contingencia: si el condominio EXIGE autorización previa para este tipo de
    // visita, el registro directo solo se admite con un QR ya validado de este condominio y sin uso
    // previo. Lo demás debe pasar por la solicitud de acceso (opts.viaSolicitud).
    if (!opts?.viaSolicitud) {
      const cfg = (
        await this.repo.query(
          `SELECT exigir_autorizacion_previa AS e, tipos_exigidos AS t
             FROM condominio_acceso_config WHERE condominio_id = $1`,
          [condominioId],
        )
      )?.[0];
      if (cfg?.e && (cfg.t ?? []).includes(dto.tipo_visita)) {
        const qrOk = dto.id_autorizacion_qr
          ? (
              await this.repo.query(
                `SELECT 1 FROM autorizacion_qr q
                  WHERE q.id = $1 AND q.condominio_id = $2 AND q.usado
                    AND NOT EXISTS (SELECT 1 FROM registros_ingreso r WHERE r.id_autorizacion_qr = q.id)`,
                [dto.id_autorizacion_qr, condominioId],
              )
            ).length > 0
          : false;
        if (!qrOk) {
          throw new ForbiddenException(
            'Este condominio exige solicitar autorización al responsable de la vivienda antes del ingreso.',
          );
        }
      }
    }
    // El QR asociado debe ser del mismo condominio.
    if (dto.id_autorizacion_qr) {
      const propio = await this.repo.query(
        `SELECT 1 FROM autorizacion_qr WHERE id = $1 AND condominio_id = $2`,
        [dto.id_autorizacion_qr, condominioId],
      );
      if (!propio?.length) {
        throw new BadRequestException('La autorización QR indicada no existe.');
      }
    }
    const anotado = horaSinConexion(dto.ingreso_sin_conexion);
    try {
      const propio = { id_guardia: idGuardia, condominio_id: condominioId };
      const turnoActivo = await this.turnosRepo.findOne({
        // Turno abierto del guardia autenticado (no el último de toda la BD). Un ingreso anotado sin
        // conexión pertenece al turno que cubría esa hora, aunque ya esté cerrado.
        where: anotado
          ? [
              {
                ...propio,
                observacion_termino: IsNull(),
                fecha_hora_inicio: LessThanOrEqual(anotado),
              },
              {
                ...propio,
                fecha_hora_inicio: LessThanOrEqual(anotado),
                fecha_hora_termino: MoreThanOrEqual(anotado),
              },
            ]
          : { ...propio, observacion_termino: IsNull() },
        relations: ['guardia'],
        order: { fecha_hora_inicio: 'DESC' },
      });

      if (!turnoActivo || !turnoActivo.guardia) {
        throw new BadRequestException(
          'No hay un turno activo para registrar ingresos.',
        );
      }

      const { guardia } = turnoActivo;

      const fechaChile = anotado ?? horaChile(new Date());

      let rutLimpio: string | null = null;
      if (dto.rut) {
        rutLimpio = dto.rut
          .replace(/\./g, '')
          .replace(/[^0-9kK-]/g, '')
          .toUpperCase();
        if (!/^[0-9]{7,8}-[0-9K]$/.test(rutLimpio)) rutLimpio = null;
      }

      const nuevo = this.repo.create({
        nombre: dto.nombre?.trim() || null,
        rut: rutLimpio,
        patente: dto.patente?.trim() || null,
        tipoVehiculo: dto.tipo_vehiculo?.trim() || null,
        autorizadoPor: dto.autorizado_por.trim(),
        lugarDestino: dto.lugar_destino.trim(),
        tipoVisita: dto.tipo_visita,
        fechaHoraIngreso: fechaChile,
        alertaDelivery: false,
        alertaLeida: false,
        claveEnvio: dto.clave_envio ?? null,
        condominio_id: condominioId,
        id_porteria:
          turnoActivo.id_porteria ??
          (await this.porteriaDelGuardia(idGuardia, condominioId)),
        guardia,
        autorizacionQR: dto.id_autorizacion_qr
          ? { id: dto.id_autorizacion_qr }
          : null,
      });

      const acompanantes = (dto.acompanantes ?? []).filter((a) =>
        a?.nombre?.trim(),
      );
      let guardado: RegistroIngreso;
      if (!acompanantes.length) {
        guardado = await this.repo.save(nuevo);
      } else {
        // Entra el vehículo con todos sus ocupantes o no entra ninguno.
        guardado = await this.repo.manager.transaction(async (em) => {
          const principal = await em.save(nuevo);
          await em.save(
            acompanantes.map((a) =>
              this.repo.create({
                ...this.datosDeAcompanante(principal, a),
                guardia,
                fechaHoraIngreso: fechaChile,
              }),
            ),
          );
          return principal;
        });
      }

      const registro = await this.repo.findOne({
        where: { id: guardado.id },
        relations: ['guardia', 'autorizacionQR'],
      });

      if (!registro)
        throw new NotFoundException(
          'No se pudo recuperar el registro recién creado',
        );

      this.gateway.emitirNuevoRegistro(await this.paraEmitir(registro));
      this.publicarIngreso(registro);
      if (acompanantes.length) await this.avisarAcompanantes(registro.id);

      return registro;
    } catch (error: any) {
      // Dos envíos simultáneos con la misma clave: gana el primero y el otro lo recibe
      if (error?.code === '23505') {
        const ganador = await this.porClaveEnvio(dto.clave_envio, condominioId);
        if (ganador) return ganador;
      }
      // Los errores HTTP esperados (400, 404...) se devuelven tal cual; antes todo se convertía en 500.
      if (error instanceof HttpException) throw error;
      this.logger.error(error?.message, error?.stack);
      throw new InternalServerErrorException('Error interno del servidor');
    }
  }

  /**
   * Datos de un acompañante: lo del vehículo y de la visita se copia del registro principal
   * (misma patente, destino, autorizante, portería y QR); solo el nombre y el RUT son propios.
   */
  private datosDeAcompanante(
    principal: RegistroIngreso,
    a: AcompananteDto,
  ): Partial<RegistroIngreso> {
    return {
      condominio_id: principal.condominio_id,
      nombre: a.nombre.trim(),
      rut: limpiarRut(a.rut),
      patente: principal.patente ?? null,
      tipoVehiculo: principal.tipoVehiculo ?? null,
      autorizadoPor: principal.autorizadoPor,
      lugarDestino: principal.lugarDestino,
      tipoVisita: principal.tipoVisita,
      id_porteria: principal.id_porteria ?? null,
      idRegistroPrincipal: principal.id,
      alertaDelivery: false,
      alertaLeida: false,
      autorizacionQR: principal.autorizacionQR ?? null,
    };
  }

  /** Lo que se emite en tiempo real lleva la portería (si el condominio tiene varias), igual que las listas. */
  private async paraEmitir(r: RegistroIngreso): Promise<RegistroIngreso> {
    const [conNombre] = await conPorteria(this.repo, [r], r.condominio_id);
    return conNombre;
  }

  /** Avisa en tiempo real y publica los acompañantes recién guardados de un registro. */
  private async avisarAcompanantes(idPrincipal: number): Promise<void> {
    const extras = await this.repo.find({
      where: { idRegistroPrincipal: idPrincipal },
      relations: ['guardia', 'autorizacionQR'],
      order: { id: 'ASC' },
    });
    for (const e of extras) {
      this.gateway.emitirNuevoRegistro(await this.paraEmitir(e));
      this.publicarIngreso(e);
    }
  }

  /**
   * Suma personas a un ingreso ya registrado (llegaron en el mismo vehículo). Se ligan al registro
   * principal y heredan su patente, destino, autorizante, portería y hora de ingreso. Si se indica
   * un registro que ya es de un acompañante, se suman al principal. Con la salida del vehículo
   * registrada ya no se puede agregar a nadie.
   */
  async agregarAcompanantes(
    idRegistro: number,
    personas: AcompananteDto[],
    idGuardia: number | null | undefined,
    condominioId: number,
    claveEnvio?: string,
  ): Promise<RegistroIngreso[]> {
    const repetido = await this.porClaveEnvio(claveEnvio, condominioId);
    if (repetido) return [repetido];
    const lista = (personas ?? []).filter((p) => p?.nombre?.trim());
    if (!lista.length) {
      throw new BadRequestException(
        'Indica el nombre de la persona a agregar.',
      );
    }
    const turno = await this.exigirTurnoActivo(idGuardia, condominioId);
    const base = await this.findOne(idRegistro, condominioId);
    const principal = base.idRegistroPrincipal
      ? await this.findOne(base.idRegistroPrincipal, condominioId)
      : base;
    if (principal.fechaHoraSalida) {
      throw new BadRequestException(
        'Este vehículo ya registró su salida: no se pueden agregar más personas.',
      );
    }
    const yaIngresados = await this.repo.count({
      where: { idRegistroPrincipal: principal.id, condominio_id: condominioId },
    });
    if (yaIngresados + lista.length > MAX_ACOMPANANTES_QR) {
      throw new BadRequestException(
        `Máximo ${MAX_ACOMPANANTES_QR} acompañantes por vehículo (ya hay ${yaIngresados}).`,
      );
    }
    try {
      const guardados = await this.repo.save(
        lista.map((a, i) =>
          this.repo.create({
            ...this.datosDeAcompanante(principal, a),
            claveEnvio: i === 0 ? (claveEnvio ?? null) : null,
            guardia: turno.guardia,
            fechaHoraIngreso: principal.fechaHoraIngreso,
          }),
        ),
      );
      const registros: RegistroIngreso[] = [];
      for (const g of guardados) {
        const r = await this.repo.findOne({
          where: { id: g.id },
          relations: ['guardia', 'autorizacionQR'],
        });
        if (!r) continue;
        registros.push(r);
        this.gateway.emitirNuevoRegistro(await this.paraEmitir(r));
        this.publicarIngreso(r);
      }
      return registros;
    } catch (error: any) {
      if (error?.code === '23505') {
        const ganador = await this.porClaveEnvio(claveEnvio, condominioId);
        if (ganador) return [ganador];
      }
      if (error instanceof HttpException) throw error;
      this.logger.error(error?.message, error?.stack);
      throw new InternalServerErrorException('Error interno del servidor');
    }
  }

  /**
   * Ingreso confirmado por el guardia con un código QR: un registro por persona (la principal y
   * quienes llegan con ella), todos con la misma hora, destino y autorizante, guardados juntos
   * (entran todos o ninguno). El vehículo queda solo en el registro principal para no contarlo
   * varias veces. Avisa en tiempo real y publica cada ingreso igual que el registro manual.
   */
  async registrarIngresoQr(
    d: {
      idGuardia: number;
      idAutorizacion: number;
      tipoVisita: string;
      autorizadoPor?: string | null;
      lugarDestino?: string | null;
      patente?: string | null;
      tipoVehiculo?: string | null;
      claveEnvio?: string;
      /** La persona principal va primero. El vehículo se asigna a todas (llegan juntas). */
      personas: { nombre: string; rut?: string | null }[];
    },
    condominioId: number,
  ): Promise<RegistroIngreso[]> {
    const ahora = new Date();
    const idPorteria = await this.porteriaDelGuardia(d.idGuardia, condominioId);
    const entidades = d.personas.map((p, i) =>
      this.repo.create({
        claveEnvio: i === 0 ? (d.claveEnvio ?? null) : null,
        condominio_id: condominioId,
        nombre: p.nombre?.trim() || null,
        rut: limpiarRut(p.rut),
        patente: d.patente?.trim() || null,
        tipoVehiculo: d.tipoVehiculo?.trim() || null,
        autorizadoPor: d.autorizadoPor?.trim() || 'Desconocido',
        lugarDestino: d.lugarDestino?.trim() || 'No especificado',
        tipoVisita: (d.tipoVisita || 'visita') as RegistroIngreso['tipoVisita'],
        fechaHoraIngreso: ahora,
        alertaDelivery: false,
        alertaLeida: false,
        id_porteria: idPorteria,
        guardia: { id: d.idGuardia } as any,
        autorizacionQR: { id: d.idAutorizacion } as any,
      }),
    );
    const guardados = await this.repo.save(entidades);
    const registros: RegistroIngreso[] = [];
    for (const g of guardados) {
      const r = await this.repo.findOne({
        where: { id: g.id },
        relations: ['guardia', 'autorizacionQR'],
      });
      if (!r) continue;
      registros.push(r);
      this.gateway.emitirNuevoRegistro(await this.paraEmitir(r));
      this.publicarIngreso(r);
    }
    return registros;
  }

  async update(
    id: number,
    dto: UpdateRegistroIngresoDto,
    condominioId: number,
  ): Promise<RegistroIngreso> {
    const registro = await this.findOne(id, condominioId);
    // Solo campos editables: no se permite mover un registro de condominio ni cambiar su guardia.
    if (dto.nombre !== undefined) registro.nombre = dto.nombre?.trim() || null;
    if (dto.patente !== undefined)
      registro.patente = dto.patente?.trim() || null;
    if (dto.tipo_vehiculo !== undefined)
      registro.tipoVehiculo = dto.tipo_vehiculo?.trim() || null;
    if (dto.autorizado_por !== undefined)
      registro.autorizadoPor = dto.autorizado_por.trim();
    if (dto.lugar_destino !== undefined)
      registro.lugarDestino = dto.lugar_destino.trim();
    if (dto.fecha_hora_salida !== undefined)
      registro.fechaHoraSalida = dto.fecha_hora_salida;
    return this.repo.save(registro);
  }

  async registrarSalida(
    id: number,
    condominioId: number,
    idGuardia?: number | null,
  ): Promise<RegistroIngreso> {
    // Con guardia (siempre desde la API) exige su turno en curso.
    if (idGuardia !== undefined) {
      await this.exigirTurnoActivo(idGuardia, condominioId);
    }
    const registro = await this.findOne(id, condominioId);

    registro.fechaHoraSalida = new Date();
    const guardado = await this.repo.save(registro);

    // Al salir el registro principal salen con él quienes iban en el mismo vehículo
    if (!registro.idRegistroPrincipal) {
      await this.repo.update(
        {
          idRegistroPrincipal: registro.id,
          condominio_id: condominioId,
          fechaHoraSalida: IsNull(),
        },
        { fechaHoraSalida: guardado.fechaHoraSalida },
      );
    }

    //  Enviar actualización a front para detener el cronómetro
    this.gateway.emitirAlertaDelivery(guardado);

    return guardado;
  }

  async remove(id: number, condominioId: number): Promise<RegistroIngreso> {
    const registro = await this.findOne(id, condominioId);
    return this.repo.remove(registro);
  }

  async listarTodasVisitas(condominioId: number): Promise<RegistroIngreso[]> {
    try {
      const registros = await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['guardia', 'autorizacionQR'],
        order: { fechaHoraIngreso: 'DESC' },
      });
      return await conPorteria(this.repo, registros, condominioId);
    } catch {
      throw new InternalServerErrorException(
        'Error al listar todas las visitas registradas.',
      );
    }
  }

  async marcarAlertaLeida(id: number, condominioId: number) {
    const registro = await this.findOne(id, condominioId);
    registro.alertaLeida = true;
    return this.repo.save(registro);
  }

  async obtenerDeliveriesLargos(
    condominioId: number,
  ): Promise<RegistroIngreso[]> {
    return this.repo.find({
      where: {
        condominio_id: condominioId,
        tipoVisita: 'delivery',
        alertaDelivery: true,
        alertaLeida: false,
        idRegistroPrincipal: IsNull(),
      },
      // Primero los que siguen dentro; con tope para no arrastrar meses de alertas sin leer.
      order: {
        fechaHoraSalida: { direction: 'DESC', nulls: 'FIRST' },
        fechaHoraIngreso: 'DESC',
      },
      take: 200,
    });
  }
}
