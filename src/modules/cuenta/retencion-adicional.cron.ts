import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

/**
 * Complementa a RetencionCron: purga datos personales que no cubría (IP/navegador de sesiones, mensajes,
 * solicitudes de acceso, notificaciones). Meses por variable de entorno; vacío = por defecto; 0 = no purgar.
 *   RETENCION_SESIONES_MESES (6) · RETENCION_MENSAJES_MESES (12)
 *   RETENCION_SOLICITUDES_ACCESO_MESES (12) · RETENCION_NOTIFICACIONES_MESES (12)
 * Las solicitudes de derechos NO se purgan: son la evidencia de haberlas respondido en plazo.
 */
const meses = (v: string | undefined, porDefecto: number) => {
  if (v === undefined || v.trim() === '') return porDefecto;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

@Injectable()
export class RetencionAdicionalCron {
  private readonly logger = new Logger(RetencionAdicionalCron.name);
  private corriendo = false;

  constructor(private readonly ds: DataSource) {}

  @Cron('45 3 * * *', { timeZone: 'America/Santiago' })
  async purgar() {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      const tareas = [
        { nombre: 'Sesiones (IP / navegador)', env: 'RETENCION_SESIONES_MESES', defecto: 6,
          sql: `DELETE FROM sesiones WHERE expira_en < now() - make_interval(months => $1)
                   OR revocada_en < now() - make_interval(months => $1)` },
        { nombre: 'Mensajes de comunicaciones', env: 'RETENCION_MENSAJES_MESES', defecto: 12,
          sql: `DELETE FROM comunicacion_mensajes WHERE fecha < now() - make_interval(months => $1)` },
        { nombre: 'Solicitudes de acceso (datos de la visita)', env: 'RETENCION_SOLICITUDES_ACCESO_MESES', defecto: 12,
          sql: `UPDATE solicitudes_acceso SET nombre_visita = NULL, rut = NULL, patente = NULL
                 WHERE creado_en < now() - make_interval(months => $1)
                   AND (nombre_visita IS NOT NULL OR rut IS NOT NULL OR patente IS NOT NULL)` },
        { nombre: 'Notificaciones', env: 'RETENCION_NOTIFICACIONES_MESES', defecto: 12,
          sql: `DELETE FROM notificaciones WHERE creado_en < now() - make_interval(months => $1)` },
      ];
      for (const t of tareas) {
        const n = meses(process.env[t.env], t.defecto);
        if (!n) continue;
        try {
          const r = await this.ds.query(t.sql, [n]);
          this.logger.log(`${t.nombre}: purga (> ${n} meses): ${r?.[1] ?? '?'}`);
        } catch (e) {
          this.logger.error(`Error en la purga de «${t.nombre}»`, e as Error);
        }
      }
    } finally {
      this.corriendo = false;
    }
  }
}
