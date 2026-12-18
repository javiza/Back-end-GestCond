import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

/**
 * Principio de calidad y limitación de conservación: los datos no se guardan más de lo necesario.
 * Plazos por variable de entorno (en meses). Vacía = plazo por defecto; 0 = no purgar.
 *
 *   RETENCION_REGISTROS_INGRESO_MESES  registros de visitas/ingresos (defecto 12)
 *   RETENCION_SOLICITUDES_QR_MESES     autorizaciones QR vencidas con datos de la visita (defecto 12)
 *   RETENCION_USUARIOS_INACTIVOS_MESES anonimiza cuentas desactivadas hace más de N meses (defecto 24)
 */
/** Sin variable definida rige el plazo por defecto; `0` apaga esa purga. */
const meses = (v: string | undefined, porDefecto: number) => {
  if (v === undefined || v.trim() === '') return porDefecto;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

@Injectable()
export class RetencionCron {
  private readonly logger = new Logger(RetencionCron.name);
  private corriendo = false;

  constructor(private readonly ds: DataSource) {}

  @Cron('30 3 * * *', { timeZone: 'America/Santiago' })
  async purgar() {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      const ingresos = meses(process.env.RETENCION_REGISTROS_INGRESO_MESES, 12);
      if (ingresos) {
        const r = await this.ds.query(
          `DELETE FROM registros_ingreso
            WHERE fecha_hora_ingreso < now() - make_interval(months => $1)`,
          [ingresos],
        );
        this.logger.log(`Registros de ingreso purgados (> ${ingresos} meses): ${r?.[1] ?? '?'}`);
      }

      const qr = meses(process.env.RETENCION_SOLICITUDES_QR_MESES, 12);
      if (qr) {
        // Se conserva el registro operativo pero se borran los datos identificables de la visita.
        const r = await this.ds.query(
          `UPDATE autorizacion_qr
              SET nombre_visita = 'Visita eliminada', rut = NULL, patente = NULL
            WHERE fecha_hora < now() - make_interval(months => $1)
              AND (rut IS NOT NULL OR patente IS NOT NULL OR nombre_visita <> 'Visita eliminada')`,
          [qr],
        );
        this.logger.log(`Autorizaciones QR anonimizadas (> ${qr} meses): ${r?.[1] ?? '?'}`);
      }

      const inactivos = meses(process.env.RETENCION_USUARIOS_INACTIVOS_MESES, 24);
      if (inactivos) {
        const r = await this.ds.query(
          `UPDATE usuarios
              SET nombre = 'Usuario eliminado',
                  email = 'eliminado-' || id || '@anonimo.invalid',
                  rut = 'ANON-' || id,
                  password = '!',
                  token_version = token_version + 1
            WHERE activo = FALSE
              AND rut NOT LIKE 'ANON-%'
              AND desactivado_en < now() - make_interval(months => $1)`,
          [inactivos],
        );
        this.logger.log(`Usuarios anonimizados (> ${inactivos} meses): ${r?.[1] ?? '?'}`);
      }
    } catch (e) {
      this.logger.error('Error en la purga de retención', e as Error);
    } finally {
      this.corriendo = false;
    }
  }
}
