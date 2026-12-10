import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository, SelectQueryBuilder } from 'typeorm';
import { RegistroIngreso } from './entities/registro-ingreso.entity';
import { Residente } from '../residentes/entities/residente.entity';
import { MisIngresosDto } from './dto/mis-ingresos.dto';
import { normalizar } from '../reportes/busqueda.util';
import { porteriaDe, porteriasSiHayVarias } from './porteria.util';

/** Ingresos que puede consultar el locatario autenticado (solo lectura). */
@Injectable()
export class MisIngresosService {
  constructor(
    @InjectRepository(RegistroIngreso)
    private readonly ingresosRepo: Repository<RegistroIngreso>,
    @InjectRepository(Residente)
    private readonly residentesRepo: Repository<Residente>,
  ) {}

  /**
   * El dueño ve todos los ingresos de su casa; los demás residentes, solo los de las visitas que
   * ellos autorizaron con código QR. La casa y el usuario salen siempre de la sesión.
   */
  async listar(
    idUsuario: number,
    condominioId: number,
    filtros: MisIngresosDto = {},
  ) {
    const yo = await this.residentesRepo.findOne({
      where: {
        usuario: { id: idUsuario },
        condominio_id: condominioId,
        activo: true,
      },
      relations: { casa: true },
    });
    if (!yo) {
      throw new ForbiddenException(
        'Tu sesión no está asociada a un residente activo.',
      );
    }
    if (!yo.casa) {
      throw new BadRequestException('Tu residente no tiene una casa asignada.');
    }
    const casa = yo.casa;

    const consulta = this.ingresosRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.guardia', 'g')
      .leftJoinAndSelect('r.autorizacionQR', 'q')
      .leftJoin('q.usuario', 'u')
      .where('r.condominio_id = :condominioId', { condominioId })
      .andWhere(
        new Brackets((o) => {
          // Autorizados por mí
          o.where('u.id = :idUsuario', { idUsuario });
          if (!yo.es_dueno) return;
          // Registrados por el guardia con mi casa como destino
          o.orWhere('LOWER(TRIM(r.lugarDestino)) = LOWER(TRIM(:direccion))', {
            direccion: casa.direccion,
          });
          // Gestionados con solicitud de acceso a mi casa
          o.orWhere(
            `EXISTS (SELECT 1 FROM solicitudes_acceso s
                      WHERE s.id_registro_ingreso = r.id
                        AND s.condominio_id = :condominioId AND s.id_casa = :idCasa)`,
            { idCasa: casa.id },
          );
        }),
      )
      .orderBy('r.fechaHoraIngreso', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .take(filtros.limite ?? 5);

    this.aplicarBusqueda(consulta, filtros);
    const [registros, total] = await consulta.getManyAndCount();
    const porterias = await porteriasSiHayVarias(
      this.ingresosRepo,
      condominioId,
    );

    return {
      alcance: yo.es_dueno ? ('casa' as const) : ('propios' as const),
      total,
      // Solo los campos listados (sin datos del guardia ni de cuentas de usuario)
      ingresos: registros.map((r) => ({
        id: r.id,
        nombre: r.nombre ?? null,
        rut: r.rut ?? null,
        tipo_visita: r.tipoVisita,
        patente: r.patente ?? null,
        tipo_vehiculo: r.tipoVehiculo ?? null,
        lugar_destino: r.lugarDestino,
        autorizado_por: r.autorizadoPor,
        guardia: r.guardia?.nombre ?? null,
        // Solo si el condominio tiene más de una portería
        porteria: porteriaDe(porterias, r.id_porteria)?.nombre ?? null,
        // Si es una persona que iba en el mismo vehículo de otro ingreso: el del vehículo
        acompana_a: r.idRegistroPrincipal ?? null,
        fecha_hora_ingreso: r.fechaHoraIngreso,
        fecha_hora_salida: r.fechaHoraSalida ?? null,
        con_qr: !!r.autorizacionQR,
        motivo: r.autorizacionQR?.motivo ?? null,
      })),
    };
  }

  /**
   * Filtros sobre todo el historial visible (siempre dentro del alcance de arriba). El texto sigue
   * la misma regla que el resto de la app: sin mayúsculas ni tildes y con todas las palabras.
   */
  private aplicarBusqueda(
    consulta: SelectQueryBuilder<RegistroIngreso>,
    { texto, fecha, desde, hasta, tipo_visita }: MisIngresosDto,
  ) {
    const campos = `translate(lower(concat_ws(' ', r.nombre, r.rut, r.patente, r.tipoVehiculo, r.tipoVisita, r.lugarDestino, r.autorizadoPor, g.nombre, q.motivo )), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun')`;
    normalizar(texto)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((palabra, n) => {
        // El RUT se guarda sin puntos
        const limpia = /^[\d.]+(-[\dk])?$/.test(palabra)
          ? palabra.replace(/\./g, '')
          : palabra;
        // % y _ se buscan literalmente
        consulta.andWhere(`${campos} LIKE :palabra${n}`, {
          [`palabra${n}`]: `%${limpia.replace(/[\\%_]/g, '\\$&')}%`,
        });
      });

    // Fecha y hora se comparan con la hora local guardada en el ingreso
    if (fecha) {
      consulta.andWhere(`to_char(r.fechaHoraIngreso, 'YYYY-MM-DD') = :fecha`, {
        fecha,
      });
    }
    const hora = `to_char(r.fechaHoraIngreso, 'HH24:MI')`;
    if (desde && hasta && desde > hasta) {
      // Rango que pasa la medianoche, p. ej. de 22:00 a 06:00
      consulta.andWhere(`(${hora} >= :desde OR ${hora} <= :hasta)`, {
        desde,
        hasta,
      });
    } else {
      if (desde) consulta.andWhere(`${hora} >= :desde`, { desde });
      if (hasta) consulta.andWhere(`${hora} <= :hasta`, { hasta });
    }
    if (tipo_visita) {
      consulta.andWhere('r.tipoVisita = :tipoVisita', {
        tipoVisita: tipo_visita,
      });
    }
  }
}
