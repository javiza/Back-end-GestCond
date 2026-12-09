import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CondominioAccesoConfig } from './entities/acceso.entities';
import { ConfigAcceso } from './acceso.types';
import { UpdateConfigAccesoDto } from './dto/acceso.dto';

const CAMPOS: (keyof ConfigAcceso)[] = [
  'usar_whatsapp',
  'usar_llamada',
  'espera_whatsapp_seg',
  'espera_llamada_seg',
  'usa_segundo_responsable',
  'accion_sin_respuesta',
  'tratamiento_rechazo',
  'exigir_autorizacion_previa',
  'tipos_exigidos',
  'emergencia_habilitada',
  'emergencia_ingreso_inmediato',
  'emergencia_instrucciones',
  'emergencia_contactos',
  'instrucciones_guardia',
];

/** Configuración de acceso por condominio. TODA consulta lleva condominio_id. */
@Injectable()
export class AccesoConfigService {
  constructor(
    private readonly ds: DataSource,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Devuelve la fila del condominio; si no existe la crea con valores por defecto. */
  async obtener(condominioId: number): Promise<CondominioAccesoConfig> {
    const repo = this.ds.getRepository(CondominioAccesoConfig);
    let fila = await repo.findOne({ where: { condominio_id: condominioId } });
    if (!fila) {
      await this.ds.query(
        `INSERT INTO condominio_acceso_config (condominio_id) VALUES ($1) ON CONFLICT DO NOTHING`,
        [condominioId],
      );
      fila = await repo.findOneOrFail({
        where: { condominio_id: condominioId },
      });
    }
    return fila;
  }

  static aConfig(f: CondominioAccesoConfig): ConfigAcceso {
    const c: any = {};
    for (const k of CAMPOS) c[k] = (f as any)[k];
    return c as ConfigAcceso;
  }

  async actualizar(
    condominioId: number,
    usuarioId: number,
    dto: UpdateConfigAccesoDto,
  ) {
    await this.obtener(condominioId);
    const { motivo_cambio, ...cambios } = dto;
    return this.ds.transaction(async (m) => {
      // FOR UPDATE: dos admins editando a la vez no pisan la versión del otro.
      const [antes] = await m.query(
        `SELECT * FROM condominio_acceso_config WHERE condominio_id = $1 FOR UPDATE`,
        [condominioId],
      );
      const sets: string[] = [];
      const vals: any[] = [];
      const diff: Record<string, { antes: unknown; despues: unknown }> = {};
      for (const [k, v] of Object.entries(cambios)) {
        if (v === undefined || !CAMPOS.includes(k as keyof ConfigAcceso))
          continue;
        const actual = antes[k];
        if (JSON.stringify(actual) === JSON.stringify(v)) continue;
        diff[k] = { antes: actual, despues: v };
        vals.push(k === 'emergencia_contactos' ? JSON.stringify(v) : v);
        sets.push(
          k === 'emergencia_contactos'
            ? `${k} = $${vals.length}::jsonb`
            : `${k} = $${vals.length}`,
        );
      }
      if (!sets.length) return this.obtener(condominioId);
      vals.push(usuarioId, condominioId);
      await m.query(
        `UPDATE condominio_acceso_config
            SET ${sets.join(', ')}, version = version + 1,
                actualizado_por = $${vals.length - 1}, actualizado_en = now()
          WHERE condominio_id = $${vals.length}`,
        vals,
      );
      await this.auditoria.registrar(
        {
          accion: 'UPDATE',
          tabla: 'condominio_acceso_config',
          condominioId,
          registroId: condominioId,
          usuarioId,
          detalle: {
            motivo: motivo_cambio,
            version_anterior: antes.version,
            version_nueva: antes.version + 1,
            cambios: diff,
          },
        },
        m,
      );
      return m.getRepository(CondominioAccesoConfig).findOneOrFail({
        where: { condominio_id: condominioId },
      });
    });
  }

  /** Historial de cambios de reglas del condominio (sale de la auditoría existente). */
  async historial(condominioId: number, limite = 100) {
    return this.ds.query(
      `SELECT a.id, a.fecha, a.id_usuario, u.nombre AS usuario, a.detalle
         FROM auditoria a LEFT JOIN usuarios u ON u.id = a.id_usuario
        WHERE a.condominio_id = $1 AND a.tabla_afectada = 'condominio_acceso_config'
        ORDER BY a.fecha DESC, a.id DESC LIMIT $2`,
      [condominioId, Math.min(Math.max(limite, 1), 500)],
    );
  }
}
