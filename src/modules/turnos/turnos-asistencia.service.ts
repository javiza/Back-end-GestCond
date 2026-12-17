import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Turno } from './entities/turno.entity';
import { TurnoGuardiaEvento } from './entities/turno-guardia-evento.entity';
import { Guardia } from '../guardias/entities/guardia.entity';
import { EventoGuardiaDto } from './dto/evento-guardia.dto';
import { ahoraChile } from './hora-chile';

/** Quién registra el cambio, tomado SIEMPRE del token (nunca del cuerpo de la petición). */
export interface ActorAsistencia {
  rol: 'guardia' | 'administrador';
  usuarioId: number | null;
  idGuardia: number | null;
  nombre: string | null;
}

/** Minutos de gracia antes de considerar tardía una llegada. */
const TOLERANCIA_MIN = 5;

const minutos = (a: Date, b: Date) =>
  Math.round((new Date(a).getTime() - new Date(b).getTime()) / 60000);

import { exigirGuardiasLibres } from './ocupacion';

@Injectable()
export class TurnosAsistenciaService {
  constructor(
    @InjectRepository(Turno) private readonly turnos: Repository<Turno>,
    @InjectRepository(Guardia) private readonly guardias: Repository<Guardia>,
    @InjectRepository(TurnoGuardiaEvento)
    private readonly eventos: Repository<TurnoGuardiaEvento>,
  ) {}

  // ───────── Automáticos: inicio y cierre del turno ─────────

  /** Al iniciar: el encargado y los de apoyo quedan presentes con la hora del servidor. */
  async registrarInicio(turno: Turno, idsGuardias: number[], ahora: Date) {
    await this.eventos.insert(
      idsGuardias.map((id) => ({
        condominio_id: turno.condominio_id,
        id_turno: turno.id,
        id_guardia: id,
        tipo: 'llegada',
        fecha_hora_evento: ahora,
        fecha_hora_registro: ahora,
        motivo: 'Inicio de turno',
        origen: 'inicio_turno',
        registrado_por_rol: 'sistema' as const,
      })),
    );
  }

  /**
   * Un guardia que figuraba de apoyo en el turno de otro inicia su propio turno: se le anota la
   * salida de aquellos turnos (solo se agregan filas; el historial no se modifica).
   */
  async registrarSalidaPorTurnoPropio(
    idGuardia: number,
    idsTurnos: number[],
    condominioId: number,
    ahora: Date,
  ) {
    if (!idsTurnos.length) return;
    await this.eventos.insert(
      idsTurnos.map((idTurno) => ({
        condominio_id: condominioId,
        id_turno: idTurno,
        id_guardia: idGuardia,
        tipo: 'salida' as const,
        fecha_hora_evento: ahora,
        fecha_hora_registro: ahora,
        motivo: 'Inició su propio turno como responsable',
        origen: 'manual' as const,
        registrado_por_rol: 'sistema' as const,
      })),
    );
  }

  /** Al cerrar: quienes seguían presentes registran su salida con la hora del cierre. */
  async registrarCierre(turno: Turno, ahora: Date) {
    const presentes = [...(await this.presentes(turno.id))];
    if (!presentes.length) return;
    await this.eventos.insert(
      presentes.map((id) => ({
        condominio_id: turno.condominio_id,
        id_turno: turno.id,
        id_guardia: id,
        tipo: 'salida',
        fecha_hora_evento: ahora,
        fecha_hora_registro: ahora,
        motivo: 'Cierre de turno',
        origen: 'cierre_turno',
        registrado_por_rol: 'sistema' as const,
      })),
    );
  }

  // ───────── Lectura ─────────

  private async eventosDe(idTurno: number): Promise<TurnoGuardiaEvento[]> {
    return this.eventos.find({
      where: { id_turno: idTurno },
      order: { fecha_hora_evento: 'ASC', id: 'ASC' },
    });
  }

  /** Guardias presentes ahora: su último llegada/salida es una llegada. */
  async presentesDeTurno(idTurno: number): Promise<number[]> {
    return [...(await this.presentes(idTurno))];
  }

  private async presentes(idTurno: number): Promise<Set<number>> {
    return this.presentesDe(await this.eventosDe(idTurno));
  }

  private presentesDe(evs: TurnoGuardiaEvento[]): Set<number> {
    const estado = new Map<number, boolean>();
    for (const e of evs) {
      if (e.tipo === 'llegada') estado.set(e.id_guardia, true);
      else if (e.tipo === 'salida') estado.set(e.id_guardia, false);
    }
    return new Set([...estado].filter(([, p]) => p).map(([id]) => id));
  }

  private async turnoDe(id: number, condominioId: number): Promise<Turno> {
    const turno = await this.turnos.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['guardia', 'guardias_apoyo'],
    });
    if (!turno) throw new NotFoundException('Turno no encontrado.');
    return turno;
  }

  /** Cantidad de cambios manuales (tardanzas, salidas, ausencias) por turno, para avisar al administrador. */
  async novedadesPorTurno(condominioId: number): Promise<Map<number, number>> {
    const filas = await this.eventos
      .createQueryBuilder('e')
      .select('e.id_turno', 'id_turno')
      .addSelect('COUNT(*)', 'n')
      .where('e.condominio_id = :c AND e.origen = :o', {
        c: condominioId,
        o: 'manual',
      })
      .groupBy('e.id_turno')
      .getRawMany<{ id_turno: number; n: string }>();
    return new Map(filas.map((f) => [Number(f.id_turno), Number(f.n)]));
  }

  /** Resumen por guardia + historial completo, listo para mostrar. */
  async resumen(idTurno: number, condominioId: number) {
    const turno = await this.turnoDe(idTurno, condominioId);
    const evs = await this.eventosDe(idTurno);
    const presentes = this.presentesDe(evs);

    const porGuardia = new Map<number, TurnoGuardiaEvento[]>();
    for (const e of evs) {
      porGuardia.set(e.id_guardia, [
        ...(porGuardia.get(e.id_guardia) ?? []),
        e,
      ]);
    }

    const guardias = [...porGuardia].map(([id, lista]) => {
      const llegadas = lista.filter((e) => e.tipo === 'llegada');
      const salidas = lista.filter((e) => e.tipo === 'salida');
      const primera = llegadas[0];
      const ultimaSalida = salidas[salidas.length - 1];
      const tarde = primera
        ? minutos(primera.fecha_hora_evento, turno.fecha_hora_inicio)
        : 0;
      const llegoTarde =
        !!primera && primera.origen === 'manual' && tarde > TOLERANCIA_MIN;
      const salioAntes = !!ultimaSalida && ultimaSalida.origen === 'manual';
      let estado: 'presente' | 'se_retiro' | 'ausente' | 'finalizado';
      if (presentes.has(id)) estado = 'presente';
      else if (!primera) estado = 'ausente';
      else if (salioAntes) estado = 'se_retiro';
      else estado = 'finalizado';
      return {
        id_guardia: id,
        nombre: lista[0].guardia?.nombre ?? `Guardia ${id}`,
        es_encargado: turno.id_guardia === id,
        estado,
        hora_llegada: primera?.fecha_hora_evento ?? null,
        hora_salida: ultimaSalida?.fecha_hora_evento ?? null,
        llego_tarde: llegoTarde,
        minutos_tarde: llegoTarde ? tarde : 0,
        salida_anticipada: salioAntes,
        responsables: [
          ...new Set(
            lista
              .filter((e) => e.responsable)
              .map((e) => e.responsable!.nombre),
          ),
        ],
      };
    });

    return {
      id_turno: turno.id,
      abierto: !turno.observacion_termino,
      id_encargado: turno.id_guardia ?? null,
      guardias,
      /** Guardias presentes ahora que pueden responder por otro. */
      presentes: [...presentes],
      eventos: evs.map((e) => ({
        id: e.id,
        tipo: e.tipo,
        id_guardia: e.id_guardia,
        guardia: e.guardia?.nombre ?? null,
        fecha_hora_evento: e.fecha_hora_evento,
        fecha_hora_registro: e.fecha_hora_registro,
        hora_corregida: e.hora_corregida,
        responsable: e.responsable?.nombre ?? null,
        motivo: e.motivo,
        origen: e.origen,
        registrado_por_rol: e.registrado_por_rol,
        registrado_por_nombre: e.registrado_por_nombre ?? null,
      })),
    };
  }

  // ───────── Registrar un cambio ─────────

  async registrar(
    idTurno: number,
    dto: EventoGuardiaDto,
    condominioId: number,
    actor: ActorAsistencia,
  ) {
    const turno = await this.turnoDe(idTurno, condominioId);
    const esAdmin = actor.rol === 'administrador';
    const abierto = !turno.observacion_termino;

    if (!esAdmin) {
      // Un guardia solo opera sobre SU turno abierto y no puede fijar la hora.
      if (!actor.idGuardia || turno.id_guardia !== actor.idGuardia) {
        throw new ForbiddenException(
          'Solo el guardia a cargo puede registrar cambios de asistencia en su turno.',
        );
      }
      if (!abierto) {
        throw new BadRequestException(
          'El turno ya fue cerrado: solo el administrador puede corregirlo.',
        );
      }
      if (dto.fecha_hora_evento) {
        throw new ForbiddenException(
          'La hora la registra el sistema; solo el administrador puede corregirla.',
        );
      }
    }

    const afectado = await this.guardias.findOne({
      where: { id: dto.id_guardia, condominio_id: condominioId },
    });
    if (!afectado) {
      throw new NotFoundException(
        `No se encontró un guardia con ID ${dto.id_guardia}.`,
      );
    }

    const evs = await this.eventosDe(idTurno);
    const presentes = this.presentesDe(evs);
    const estaPresente = presentes.has(afectado.id);
    const esEncargado = turno.id_guardia === afectado.id;

    // Hora del evento: la del servidor, o la que corrige el administrador (nunca futura ni previa al turno).
    const ahora = ahoraChile();
    let hora = ahora;
    let corregida = false;
    if (dto.fecha_hora_evento) {
      hora = new Date(dto.fecha_hora_evento);
      corregida = true;
      if (hora.getTime() > ahora.getTime() + 60_000) {
        throw new BadRequestException(
          'La hora del evento no puede estar en el futuro.',
        );
      }
      if (hora.getTime() < new Date(turno.fecha_hora_inicio).getTime()) {
        throw new BadRequestException(
          'La hora del evento no puede ser anterior al inicio del turno.',
        );
      }
      const ultimo = [...evs]
        .reverse()
        .find((e) => e.id_guardia === afectado.id);
      if (
        ultimo &&
        hora.getTime() < new Date(ultimo.fecha_hora_evento).getTime()
      ) {
        throw new BadRequestException(
          'La hora indicada es anterior al último movimiento de este guardia en el turno.',
        );
      }
      if (
        turno.fecha_hora_termino &&
        hora.getTime() > new Date(turno.fecha_hora_termino).getTime()
      ) {
        throw new BadRequestException(
          'La hora del evento no puede ser posterior al cierre del turno.',
        );
      }
    } else if (!abierto) {
      throw new BadRequestException(
        'Para un turno cerrado indica la hora real del evento.',
      );
    }

    // Reglas por tipo
    let responsableId: number | null = dto.id_responsable ?? null;
    let nuevoEncargadoId: number | null = null;

    if (dto.tipo === 'llegada') {
      if (estaPresente)
        throw new ConflictException(
          `${afectado.nombre} ya está presente en este turno.`,
        );
      if (!afectado.activo)
        throw new BadRequestException('El guardia está inactivo.');
      const otro = await this.turnos.findOne({
        where: {
          id_guardia: afectado.id,
          condominio_id: condominioId,
          observacion_termino: IsNull(),
        },
      });
      if (otro && otro.id !== turno.id) {
        throw new ConflictException(
          `${afectado.nombre} está a cargo de otro turno en curso.`,
        );
      }
      if (abierto) {
        await exigirGuardiasLibres(
          this.turnos,
          condominioId,
          [afectado.id],
          turno.id,
        );
      }
    } else if (dto.tipo === 'salida') {
      if (!estaPresente)
        throw new ConflictException(
          `${afectado.nombre} no está presente en este turno.`,
        );
      if (abierto && presentes.size === 1) {
        throw new BadRequestException(
          'Es el único guardia presente: para terminar el turno usa «Cerrar turno».',
        );
      }
      if (esEncargado && abierto) {
        nuevoEncargadoId = dto.id_nuevo_encargado ?? responsableId;
        if (!nuevoEncargadoId) {
          throw new BadRequestException(
            'El guardia a cargo se retira: indica quién queda a cargo del turno.',
          );
        }
        if (
          nuevoEncargadoId === afectado.id ||
          !presentes.has(nuevoEncargadoId)
        ) {
          throw new BadRequestException(
            'Quien queda a cargo debe ser otro guardia presente en el turno.',
          );
        }
        responsableId = nuevoEncargadoId; // el nuevo encargado responde por el cambio
      }
    } else {
      // ausencia
      if (estaPresente)
        throw new ConflictException(
          `${afectado.nombre} está presente: registra su salida, no su ausencia.`,
        );
    }

    // Compañero responsable: obligatorio, presente en el turno y distinto del afectado.
    if (!responsableId) {
      throw new BadRequestException(
        'Indica el compañero que queda como responsable.',
      );
    }
    if (responsableId === afectado.id) {
      throw new BadRequestException(
        'El responsable debe ser otro guardia, no el mismo.',
      );
    }
    if (!presentes.has(responsableId)) {
      throw new BadRequestException(
        'El responsable debe ser un guardia presente en el turno.',
      );
    }

    const guardado = await this.eventos.save(
      this.eventos.create({
        condominio_id: condominioId,
        id_turno: turno.id,
        id_guardia: afectado.id,
        tipo: dto.tipo,
        fecha_hora_evento: hora,
        fecha_hora_registro: ahora,
        hora_corregida: corregida,
        id_responsable: responsableId,
        motivo: dto.motivo.trim(),
        origen: 'manual',
        registrado_por_rol: actor.rol,
        registrado_por_usuario_id: actor.usuarioId,
        registrado_por_nombre: actor.nombre,
      }),
    );

    // Efectos sobre el turno: quien llega se suma al apoyo; si se va el encargado, se traspasa el cargo.
    if (dto.tipo === 'llegada' && !esEncargado) {
      const yaEsta = (turno.guardias_apoyo ?? []).some(
        (g) => g.id === afectado.id,
      );
      if (!yaEsta) {
        turno.guardias_apoyo = [...(turno.guardias_apoyo ?? []), afectado];
        await this.turnos.save(turno);
      }
    }
    if (nuevoEncargadoId) {
      const nuevo = await this.guardias.findOneOrFail({
        where: { id: nuevoEncargadoId },
      });
      const anterior = turno.guardia!;
      turno.guardia = nuevo;
      turno.id_guardia = nuevo.id;
      turno.guardias_apoyo = [
        ...(turno.guardias_apoyo ?? []).filter((g) => g.id !== nuevo.id),
        anterior,
      ];
      await this.turnos.save(turno);
    }

    void guardado;
    return this.resumen(idTurno, condominioId);
  }

  /** Para bloquear el borrado de turnos con cambios de asistencia anotados. */
  async tieneCambios(idTurno: number): Promise<boolean> {
    return (
      (await this.eventos.count({
        where: { id_turno: idTurno, origen: In(['manual']) },
      })) > 0
    );
  }
}
