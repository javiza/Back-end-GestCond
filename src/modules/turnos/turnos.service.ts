import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Turno } from './entities/turno.entity';
import { TurnoObservacion } from './entities/turno-observacion.entity';
import { ObservacionTurnoDto } from './dto/observacion-turno.dto';
import { CreateTurnoDto } from './dto/create-turno.dto';
import { CerrarTurnoDto } from './dto/cerrar-turno.dto';
import { UpdateTurnoDto } from './dto/update-turno.dto';
import { Guardia } from '../guardias/entities/guardia.entity';
import { ahoraChile } from './hora-chile';
import { turnoComoRondero } from './guardia-ronda';
import { exigirGuardiasLibres, guardiasOcupados } from './ocupacion';
import { TurnosAsistenciaService } from './turnos-asistencia.service';

@Injectable()
export class TurnosService {
  constructor(
    @InjectRepository(Turno)
    private readonly repo: Repository<Turno>,

    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,

    @InjectRepository(TurnoObservacion)
    private readonly obsRepo: Repository<TurnoObservacion>,

    private readonly asistencia: TurnosAsistenciaService,
  ) {}

  /** El guardia debe existir y ser del condominio. */
  private async guardiaDelCondominio(
    id: number,
    condominioId: number,
  ): Promise<Guardia> {
    const guardia = await this.guardiasRepo.findOne({
      where: { id, condominio_id: condominioId },
    });
    if (!guardia)
      throw new NotFoundException(`No se encontró un guardia con ID ${id}.`);
    return guardia;
  }

  /**
   * Valida y devuelve los guardias de apoyo: deben ser del condominio, sin repetirse, distintos
   * del guardia a cargo y sin formar parte de otro turno en curso. Da igual a qué portería
   * estén asignados: si no están trabajando en ningún turno, están disponibles.
   */
  private async guardiasDeApoyo(
    ids: number[] | undefined,
    idEncargado: number,
    condominioId: number,
    exceptoTurno: number | null = null,
  ): Promise<Guardia[]> {
    const unicos = [...new Set(ids ?? [])].filter((i) => i !== idEncargado);
    if (!unicos.length) return [];

    const guardias = await this.guardiasRepo.find({
      where: { id: In(unicos), condominio_id: condominioId },
    });
    if (guardias.length !== unicos.length) {
      throw new NotFoundException(
        'Alguno de los guardias de apoyo no existe en este condominio.',
      );
    }

    // Un guardia asignado a otra portería también puede ser de apoyo aquí mientras no esté en
    // ningún turno en curso (lo comprueban los controles de ocupación de más abajo).
    const ocupados = await this.repo.find({
      where: {
        id_guardia: In(unicos),
        condominio_id: condominioId,
        observacion_termino: IsNull(),
      },
    });
    if (ocupados.length) {
      const nombres = guardias
        .filter((g) => ocupados.some((t) => t.id_guardia === g.id))
        .map((g) => g.nombre)
        .join(', ');
      throw new ConflictException(
        `Ya están a cargo de otro turno en curso: ${nombres}.`,
      );
    }
    await exigirGuardiasLibres(this.repo, condominioId, unicos, exceptoTurno);
    return guardias;
  }

  /**
   * Inicia un turno. Si quien llama es un guardia (tiene id_guardia en el token) el turno es SIEMPRE
   * suyo, aunque el cuerpo traiga otro id; un administrador debe indicar id_guardia.
   */
  async create(
    dto: CreateTurnoDto,
    condominioId: number,
    idGuardiaToken: number | null = null,
  ): Promise<Turno> {
    const idGuardia = idGuardiaToken ?? dto.id_guardia;
    if (!idGuardia) {
      throw new BadRequestException(
        'Debe indicar el guardia que inicia el turno.',
      );
    }
    const guardia = await this.guardiaDelCondominio(idGuardia, condominioId);

    // Un turno es de un solo guardia, y cada guardia puede tener un único turno abierto.
    const abierto = await this.repo.findOne({
      where: {
        id_guardia: idGuardia,
        condominio_id: condominioId,
        observacion_termino: IsNull(),
      },
    });
    if (abierto) {
      throw new ConflictException(
        'Ya tienes un turno en curso. Ciérralo antes de iniciar otro.',
      );
    }

    // Quien está a cargo de otro turno no puede iniciar uno nuevo. En cambio, quien solo figura de
    // apoyo en el turno de otro responsable sí puede iniciar el suyo: al hacerlo deja ese turno
    // (se le registra la salida, más abajo, una vez validado todo lo demás).
    const ocupaciones = await guardiasOcupados(this.repo, condominioId, [
      idGuardia,
    ]);
    if (ocupaciones.some((o) => o.id_guardia === o.id_responsable)) {
      await exigirGuardiasLibres(this.repo, condominioId, [idGuardia]);
    }
    const comoApoyo = ocupaciones.filter(
      (o) => o.id_guardia !== o.id_responsable,
    );
    const turnosQueDeja = comoApoyo.map((o) => o.id_turno);
    // Antes de sacarlo del turno ajeno se le avisa y debe confirmarlo (el front reintenta con
    // confirmar_salida_apoyo = true).
    if (comoApoyo.length && !dto.confirmar_salida_apoyo) {
      const responsables = [...new Set(comoApoyo.map((o) => o.responsable))];
      throw new ConflictException({
        statusCode: 409,
        error: 'APOYO_EN_OTRO_TURNO',
        message: `Figuras como guardia de apoyo en el turno de ${responsables.join(', ')}. Si inicias tu propio turno saldrás de ese turno.`,
      });
    }

    await this.validarPorteria(dto.id_porteria, condominioId);
    // Quienes acompañan el turno hacen ronda desde el primer momento
    const apoyo = await this.guardiasDeApoyo(
      dto.ids_guardias_apoyo,
      idGuardia,
      condominioId,
    );

    const guardado = await this.repo.save(
      this.repo.create({
        observacion_inicio: dto.observacion_inicio,
        guardia,
        guardias_apoyo: apoyo,
        condominio_id: condominioId,
        id_porteria: dto.id_porteria ?? null,
        fecha_hora_inicio: ahoraChile(),
      }),
    );

    // Sale del turno ajeno donde figuraba de apoyo; el historial de asistencia conserva el registro.
    if (turnosQueDeja.length) {
      await this.asistencia.registrarSalidaPorTurnoPropio(
        idGuardia,
        turnosQueDeja,
        condominioId,
        guardado.fecha_hora_inicio,
      );
    }

    await this.asistencia.registrarInicio(
      guardado,
      [idGuardia, ...apoyo.map((g) => g.id)],
      guardado.fecha_hora_inicio,
    );

    return this.findOne(guardado.id, condominioId);
  }

  /** La portería del turno es opcional; si se elige, debe estar activa y sin otro turno en curso. */
  private async validarPorteria(
    id: number | undefined,
    condominioId: number,
  ): Promise<void> {
    const activas: { id: number }[] =
      (await this.repo.query(
        `SELECT id FROM porterias WHERE condominio_id = $1 AND activa`,
        [condominioId],
      )) ?? [];
    if (!id) return;
    if (!activas.some((p) => p.id === id)) {
      throw new NotFoundException('La portería no existe o está desactivada.');
    }
    const ocupada = await this.repo.findOne({
      where: {
        id_porteria: id,
        condominio_id: condominioId,
        observacion_termino: IsNull(),
      },
    });
    if (ocupada) {
      throw new ConflictException('Esa portería ya tiene un turno en curso.');
    }
  }

  /** Solo el responsable (o el administrador) cambia el turno; el turno debe seguir abierto. */
  private async turnoGestionable(
    id: number,
    condominioId: number,
    idGuardiaToken: number | null,
    accion: string,
  ): Promise<Turno> {
    const turno = await this.cargar(id, condominioId);
    if (turno.observacion_termino) {
      throw new BadRequestException('Este turno ya fue cerrado.');
    }
    if (idGuardiaToken && turno.id_guardia !== idGuardiaToken) {
      throw new ForbiddenException(`Solo el guardia a cargo puede ${accion}.`);
    }
    return turno;
  }

  /** Pasa el cargo a otro guardia presente; quien lo dejaba queda como guardia de ronda. */
  async relevar(
    id: number,
    idNuevo: number,
    condominioId: number,
    idGuardiaToken: number | null,
  ): Promise<Turno> {
    const turno = await this.turnoGestionable(
      id,
      condominioId,
      idGuardiaToken,
      'pasar el cargo',
    );
    if (idNuevo === turno.id_guardia) {
      throw new BadRequestException('Ese guardia ya está a cargo del turno.');
    }
    const nuevo = (turno.guardias_apoyo ?? []).find((g) => g.id === idNuevo);
    const presentes = await this.asistencia.presentesDeTurno(turno.id);
    if (!nuevo || !presentes.includes(idNuevo)) {
      throw new BadRequestException(
        'Quien queda a cargo debe estar presente en este turno.',
      );
    }
    const anterior = turno.guardia!;
    const ahora = ahoraChile();
    turno.guardia = nuevo;
    turno.id_guardia = nuevo.id;
    turno.guardias_apoyo = [
      ...(turno.guardias_apoyo ?? []).filter((g) => g.id !== nuevo.id),
      anterior,
    ];
    await this.repo.save(turno);
    await this.obsRepo.save(
      this.obsRepo.create({
        condominio_id: condominioId,
        id_turno: turno.id,
        id_guardia: anterior.id,
        observacion: `Relevo: ${anterior.nombre} deja el cargo y queda a cargo ${nuevo.nombre}.`,
        fecha_hora: ahora,
      }),
    );
    return this.findOne(turno.id, condominioId);
  }

  // Cerrar turno (término)
  async cerrarTurno(
    id: number,
    dto: CerrarTurnoDto,
    condominioId: number,
    idGuardiaToken: number | null = null,
  ): Promise<Turno> {
    const turno = await this.cargar(id, condominioId);
    // Un guardia solo puede cerrar SU propio turno.
    if (idGuardiaToken && turno.id_guardia !== idGuardiaToken) {
      throw new ForbiddenException('Solo puedes cerrar tu propio turno.');
    }
    if (turno.observacion_termino) {
      throw new BadRequestException('Este turno ya fue cerrado.');
    }
    turno.observacion_termino = dto.observacion_termino;
    turno.fecha_hora_termino = ahoraChile();
    const cerrado = await this.repo.save(turno);
    await this.asistencia.registrarCierre(cerrado, turno.fecha_hora_termino);
    return cerrado;
  }

  // Listar los turnos del condominio
  async findAll(condominioId: number, soloAbiertos = false): Promise<Turno[]> {
    const turnos = await this.repo.find({
      where: {
        condominio_id: condominioId,
        ...(soloAbiertos ? { observacion_termino: IsNull() } : {}),
      },
      relations: ['guardia', 'guardias_apoyo', 'observaciones'],
      order: { fecha_hora_inicio: 'DESC' },
    });
    const novedades = await this.asistencia.novedadesPorTurno(condominioId);
    const rondas = await this.rondasPorTurno(condominioId);
    for (const t of turnos) {
      (t as Turno & { total_rondas?: number }).total_rondas =
        rondas.get(t.id) ?? 0;
      if (soloAbiertos) {
        (t as Turno & { ids_presentes?: number[] }).ids_presentes =
          await this.asistencia.presentesDeTurno(t.id);
      }
      this.ordenarObservaciones(t);
      (t as Turno & { novedades_asistencia?: number }).novedades_asistencia =
        novedades.get(t.id) ?? 0;
    }
    return turnos;
  }

  /** Cantidad de rondas hechas en cada turno (id_turno → total). */
  private async rondasPorTurno(
    condominioId: number,
  ): Promise<Map<number, number>> {
    const filas: { id_turno: number; n: string }[] =
      await this.repo.manager.query(
        `SELECT id_turno, COUNT(*) AS n FROM rondas
        WHERE condominio_id = $1 AND id_turno IS NOT NULL
        GROUP BY id_turno`,
        [condominioId],
      );
    return new Map(filas.map((f) => [Number(f.id_turno), Number(f.n)]));
  }

  /** Turno con sus guardias, sin observaciones (para operaciones internas que luego lo guardan). */
  private async cargar(id: number, condominioId: number): Promise<Turno> {
    const turno = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['guardia', 'guardias_apoyo'],
    });
    if (!turno) throw new NotFoundException('Turno no encontrado.');
    return turno;
  }

  // Buscar un turno específico dentro del condominio, con sus observaciones en orden de hora
  async findOne(id: number, condominioId: number): Promise<Turno> {
    const turno = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['guardia', 'guardias_apoyo', 'observaciones'],
    });
    if (!turno) throw new NotFoundException('Turno no encontrado.');
    this.ordenarObservaciones(turno);
    return turno;
  }

  private ordenarObservaciones(turno: Turno) {
    turno.observaciones = (turno.observaciones ?? []).sort(
      (a, b) =>
        new Date(a.fecha_hora).getTime() - new Date(b.fecha_hora).getTime() ||
        a.id - b.id,
    );
  }

  // ───────── Observaciones durante el turno ─────────

  /** Un guardia solo toca las observaciones de SU turno; el administrador, las de cualquiera. */
  private exigirDuenoYAbierto(turno: Turno, idGuardiaToken: number | null) {
    if (idGuardiaToken) {
      if (turno.id_guardia !== idGuardiaToken) {
        throw new ForbiddenException(
          'Solo el guardia a cargo puede gestionar las observaciones de su turno.',
        );
      }
      if (turno.observacion_termino) {
        throw new BadRequestException(
          'El turno ya fue cerrado: sus observaciones no se pueden modificar.',
        );
      }
    }
  }

  private async esRonderoDe(
    turno: Turno,
    idGuardia: number | null,
    condominioId: number,
  ): Promise<boolean> {
    if (!idGuardia) return false;
    return (
      (await turnoComoRondero(this.repo, idGuardia, condominioId)) === turno.id
    );
  }

  async listarObservaciones(
    idTurno: number,
    condominioId: number,
  ): Promise<TurnoObservacion[]> {
    return (await this.findOne(idTurno, condominioId)).observaciones ?? [];
  }

  /** Anota una novedad con la hora actual, solo mientras el turno está en curso. */
  async crearObservacion(
    idTurno: number,
    dto: ObservacionTurnoDto,
    condominioId: number,
    idGuardiaToken: number | null,
  ): Promise<TurnoObservacion> {
    const turno = await this.cargar(idTurno, condominioId);
    if (turno.observacion_termino) {
      throw new BadRequestException(
        'El turno ya fue cerrado: no se pueden agregar observaciones.',
      );
    }
    // Además del guardia a cargo, el guardia de ronda puede anotar observaciones generales
    if (!(await this.esRonderoDe(turno, idGuardiaToken, condominioId))) {
      this.exigirDuenoYAbierto(turno, idGuardiaToken);
    }

    const guardado = await this.obsRepo.save(
      this.obsRepo.create({
        condominio_id: condominioId,
        id_turno: turno.id,
        id_guardia: idGuardiaToken ?? turno.id_guardia ?? null,
        observacion: dto.observacion.trim(),
        fecha_hora: ahoraChile(),
      }),
    );
    return this.obsRepo.findOneOrFail({ where: { id: guardado.id } });
  }

  /** En una edición no se rechaza a quien ya estaba en este mismo turno. */
  private async guardiaDeApoyoParaEdicion(
    ids: number[],
    turno: Turno,
    condominioId: number,
  ): Promise<Guardia[]> {
    const encargado = turno.id_guardia ?? turno.guardia?.id ?? 0;
    const yaEstaban = new Set((turno.guardias_apoyo ?? []).map((g) => g.id));
    const nuevos = ids.filter((i) => !yaEstaban.has(i));
    const aceptados = await this.guardiasDeApoyo(
      nuevos,
      encargado,
      condominioId,
      turno.id,
    );
    const conservados = (turno.guardias_apoyo ?? []).filter((g) =>
      ids.includes(g.id),
    );
    return [...conservados, ...aceptados];
  }

  // Actualizar turno (uso administrativo). Solo campos editables: nunca condominio_id.
  async update(
    id: number,
    dto: UpdateTurnoDto,
    condominioId: number,
  ): Promise<Turno> {
    const turno = await this.cargar(id, condominioId);

    if (dto.id_guardia) {
      if (dto.id_guardia !== turno.id_guardia && !turno.observacion_termino) {
        await exigirGuardiasLibres(
          this.repo,
          condominioId,
          [dto.id_guardia],
          turno.id,
        );
      }
      turno.guardia = await this.guardiaDelCondominio(
        dto.id_guardia,
        condominioId,
      );
      turno.id_guardia = dto.id_guardia;
    }
    if (dto.ids_guardias_apoyo !== undefined) {
      const apoyo = await this.guardiaDeApoyoParaEdicion(
        dto.ids_guardias_apoyo,
        turno,
        condominioId,
      );
      turno.guardias_apoyo = apoyo;
    }
    // Las observaciones ya escritas son un registro de auditoría: no se reescriben.
    // Solo se admite completar una que aún está vacía.
    if (dto.observacion_inicio !== undefined) {
      if (turno.observacion_inicio?.trim())
        throw new ForbiddenException(
          'La observación de inicio ya fue registrada y no se puede modificar.',
        );
      turno.observacion_inicio = dto.observacion_inicio;
    }
    if (dto.observacion_termino !== undefined) {
      if (turno.observacion_termino?.trim())
        throw new ForbiddenException(
          'La observación de término ya fue registrada y no se puede modificar.',
        );
      turno.observacion_termino = dto.observacion_termino;
    }

    return this.repo.save(turno);
  }

  // Eliminar turno
  async remove(id: number, condominioId: number): Promise<void> {
    const turno = await this.cargar(id, condominioId);
    if (
      turno.observacion_inicio?.trim() ||
      turno.observacion_termino?.trim() ||
      (await this.obsRepo.count({ where: { id_turno: turno.id } })) > 0
    ) {
      throw new ConflictException(
        'Este turno tiene observaciones registradas y no se puede eliminar.',
      );
    }
    if (await this.asistencia.tieneCambios(turno.id)) {
      throw new ConflictException(
        'Este turno tiene cambios de asistencia registrados (llegadas, salidas o ausencias) y no se puede eliminar.',
      );
    }
    await this.repo.remove(turno);
  }
}
