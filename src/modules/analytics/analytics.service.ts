import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FiltroAnalyticsDto } from './dto/filtro-analytics.dto';

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);
  /** Refresco en curso (si lo piden varios a la vez, comparten el mismo) y cuándo terminó el último. */
  private refrescando: Promise<{ message: string }> | null = null;
  private ultimoRefresco = 0;
  private static readonly ENFRIAMIENTO_MS = 30_000;

  constructor(private readonly dataSource: DataSource) {}

  /**
   * La vista materializada contiene TODOS los condominios: cada consulta lleva siempre
   * "condominio_id = $1" (el del token). Los filtros opcionales se numeran a partir de $2.
   */
  private buildWhereAndParams(
    filtro: FiltroAnalyticsDto,
    condominioId: number,
  ) {
    const clauses: string[] = [];
    const params: any[] = [condominioId];

    if (filtro.desde) {
      params.push(filtro.desde);
      clauses.push(`fecha_registro >= $${params.length}`);
    }
    if (filtro.hasta) {
      params.push(filtro.hasta);
      clauses.push(`fecha_registro <= $${params.length}`);
    }
    if (filtro.tipo_visita) {
      params.push(`%${filtro.tipo_visita}%`);
      clauses.push(`tipo_visita ILIKE $${params.length}`);
    }
    if (filtro.tipo_vehiculo) {
      params.push(`%${filtro.tipo_vehiculo}%`);
      clauses.push(`tipo_vehiculo ILIKE $${params.length}`);
    }

    const where = clauses.length ? ' AND ' + clauses.join(' AND ') : '';
    return { where, params };
  }

  // Total de ingresos agrupados por tipo de visita
  async ingresosPorTipoVisita(
    filtro: FiltroAnalyticsDto,
    condominioId: number,
  ) {
    try {
      const { where, params } = this.buildWhereAndParams(filtro, condominioId);

      const query = `
        SELECT tipo_visita, COUNT(*) AS total
        FROM analytics.hechos_ingresos
        WHERE condominio_id = $1 ${where}
        GROUP BY tipo_visita
        ORDER BY total DESC;
      `;

      return await this.dataSource.query(query, params);
    } catch (error) {
      this.logger.error('ingresosPorTipoVisita error', (error as Error)?.stack);
      throw new InternalServerErrorException(
        'Error al obtener métricas por tipo de visita',
      );
    }
  }

  // Promedio de minutos de estadía por tipo de vehículo
  async promedioEstadiaPorVehiculo(
    filtro: FiltroAnalyticsDto,
    condominioId: number,
  ) {
    try {
      const { where, params } = this.buildWhereAndParams(filtro, condominioId);

      const query = `
        SELECT tipo_vehiculo, ROUND(AVG(minutos_estadia)::numeric, 2) AS promedio_minutos
        FROM analytics.hechos_ingresos
        WHERE condominio_id = $1 ${where}
        GROUP BY tipo_vehiculo
        ORDER BY promedio_minutos DESC;
      `;

      return await this.dataSource.query(query, params);
    } catch (error) {
      this.logger.error(
        'promedioEstadiaPorVehiculo error',
        (error as Error)?.stack,
      );
      throw new InternalServerErrorException(
        'Error al obtener promedio de estadía',
      );
    }
  }

  // Tráfico por hora del día
  async ingresosPorHora(filtro: FiltroAnalyticsDto, condominioId: number) {
    try {
      const { where, params } = this.buildWhereAndParams(filtro, condominioId);

      const query = `
        SELECT hora_ingreso::int AS hora_ingreso, COUNT(*) AS total
        FROM analytics.hechos_ingresos
        WHERE condominio_id = $1 ${where}
        GROUP BY hora_ingreso
        ORDER BY hora_ingreso ASC;
      `;

      return await this.dataSource.query(query, params);
    } catch (error) {
      this.logger.error('ingresosPorHora error', (error as Error)?.stack);
      throw new InternalServerErrorException(
        'Error al obtener ingresos por hora',
      );
    }
  }

  // Ingresos diarios (tendencia por fecha)
  async ingresosDiarios(filtro: FiltroAnalyticsDto, condominioId: number) {
    try {
      const { where, params } = this.buildWhereAndParams(filtro, condominioId);

      const query = `
        SELECT fecha_registro, COUNT(*) AS total
        FROM analytics.hechos_ingresos
        WHERE condominio_id = $1 ${where}
        GROUP BY fecha_registro
        ORDER BY fecha_registro ASC;
      `;

      return await this.dataSource.query(query, params);
    } catch (error) {
      this.logger.error('ingresosDiarios error', (error as Error)?.stack);
      throw new InternalServerErrorException(
        'Error al obtener ingresos diarios',
      );
    }
  }

  /**
   * Refresca la vista materializada (es global: incluye a todos los condominios).
   * Protecciones: (1) si ya hay un refresco en curso se reutiliza; (2) si el último terminó hace
   * menos de 30 s no se repite, porque el REFRESH sin CONCURRENTLY bloquea las lecturas de todos
   * los condominios y cualquier administrador puede invocarlo.
   */
  async refrescarVista(): Promise<{ message: string }> {
    if (this.refrescando) return this.refrescando;

    const hace = Date.now() - this.ultimoRefresco;
    if (hace < AnalyticsService.ENFRIAMIENTO_MS) {
      return {
        message: `La vista se refrescó hace ${Math.round(hace / 1000)} s; no hace falta repetirlo.`,
      };
    }

    this.refrescando = this.ejecutarRefresco().finally(() => {
      this.refrescando = null;
    });
    return this.refrescando;
  }

  // Intenta CONCURRENTLY (requiere índice único) y, si no se puede, hace el refresco normal.
  private async ejecutarRefresco(): Promise<{ message: string }> {
    const queries = [
      'REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.hechos_ingresos;',
      'REFRESH MATERIALIZED VIEW analytics.hechos_ingresos;',
    ];

    for (const q of queries) {
      const concurrente = q.includes('CONCURRENTLY');
      try {
        await this.dataSource.query(q);
        this.ultimoRefresco = Date.now();
        return {
          message: `Vista materializada refrescada correctamente (${concurrente ? 'concurrent' : 'non-concurrent'})`,
        };
      } catch (err: any) {
        if (concurrente) {
          this.logger.warn(
            `REFRESH CONCURRENTLY falló, se reintenta sin CONCURRENTLY: ${err?.message ?? err}`,
          );
          continue;
        }
        this.logger.error('refrescarVista error final', err?.stack);
        throw new InternalServerErrorException(
          'Error al refrescar la vista materializada',
        );
      }
    }
    throw new InternalServerErrorException(
      'Error al refrescar la vista materializada',
    );
  }
}
