import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MAX_CAMBIOS_TIPO_UNIDAD, TipoUnidad } from './dto/terminologia.dto';

export interface TerminologiaDto {
  /** null = el administrador todavía no eligió. */
  tipo: TipoUnidad | null;
  configurado: boolean;
  cambios_usados: number;
  cambios_restantes: number;
  max_cambios: number;
}

@Injectable()
export class TerminologiaService {
  constructor(private readonly dataSource: DataSource) {}

  private armar(tipo: TipoUnidad | null, usados: number): TerminologiaDto {
    return {
      tipo,
      configurado: tipo !== null,
      cambios_usados: usados,
      cambios_restantes: Math.max(0, MAX_CAMBIOS_TIPO_UNIDAD - usados),
      max_cambios: MAX_CAMBIOS_TIPO_UNIDAD,
    };
  }

  async obtener(condominioId: number): Promise<TerminologiaDto> {
    const rows = await this.dataSource.query(
      `SELECT tipo_unidad, cambios_tipo_unidad FROM condominios WHERE id = $1`,
      [condominioId],
    );
    if (!rows?.length) throw new NotFoundException('El condominio no existe.');
    return this.armar(rows[0].tipo_unidad, Number(rows[0].cambios_tipo_unidad));
  }

  /**
   * Primera elección: no consume cambios. Después, cada cambio a un tipo distinto consume uno
   * y, agotados los 2, se rechaza. La condición va en el propio UPDATE para que dos peticiones
   * simultáneas no puedan saltarse el límite.
   */
  async actualizar(
    condominioId: number,
    nuevo: TipoUnidad,
  ): Promise<TerminologiaDto> {
    const actual = await this.obtener(condominioId);

    if (actual.tipo === nuevo) return actual; // sin cambios: no gasta oportunidades

    if (actual.tipo === null) {
      const rows = await this.dataSource.query(
        `UPDATE condominios
            SET tipo_unidad = $2, fecha_actualizacion = NOW()
          WHERE id = $1 AND tipo_unidad IS NULL
        RETURNING tipo_unidad, cambios_tipo_unidad`,
        [condominioId, nuevo],
      );
      if (rows?.length) {
        return this.armar(
          rows[0].tipo_unidad,
          Number(rows[0].cambios_tipo_unidad),
        );
      }
      // otra petición lo eligió justo antes: se trata como un cambio normal
    }

    const rows = await this.dataSource.query(
      `UPDATE condominios
          SET tipo_unidad = $2,
              cambios_tipo_unidad = cambios_tipo_unidad + 1,
              fecha_actualizacion = NOW()
        WHERE id = $1 AND tipo_unidad IS NOT NULL AND cambios_tipo_unidad < $3
      RETURNING tipo_unidad, cambios_tipo_unidad`,
      [condominioId, nuevo, MAX_CAMBIOS_TIPO_UNIDAD],
    );
    if (!rows?.length) {
      throw new ForbiddenException(
        'Ya usaste los 2 cambios permitidos. Esta elección no se puede volver a modificar.',
      );
    }
    return this.armar(rows[0].tipo_unidad, Number(rows[0].cambios_tipo_unidad));
  }
}
