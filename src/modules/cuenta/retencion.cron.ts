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
 *   RETENCION_SESIONES_MESES           sesiones vencidas o cerradas, con IP y navegador (defecto 6)
 *   RETENCION_MENSAJES_MESES           correos y WhatsApp guardados en la app (defecto 12)
 *   RETENCION_SOLICITUDES_ACCESO_MESES solicitudes de acceso con datos de la visita (defecto 12)
 *   RETENCION_NOTIFICACIONES_MESES     notificaciones internas (defecto 12)
 * Las solicitudes de derechos se conservan como evidencia; las solicitudes externas de eliminación
 * cerradas se purgan 12 meses después de su recepción.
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
        this.logger.log(
          `Registros de ingreso purgados (> ${ingresos} meses): ${r?.[1] ?? '?'}`,
        );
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
        this.logger.log(
          `Autorizaciones QR anonimizadas (> ${qr} meses): ${r?.[1] ?? '?'}`,
        );
      }

      const inactivos = meses(
        process.env.RETENCION_USUARIOS_INACTIVOS_MESES,
        24,
      );
      if (inactivos) {
        const r = await this.ds.query(
          `UPDATE usuarios
              SET nombre = 'Usuario eliminado',
                  email = 'eliminado-' || id || '@anonimo.invalid',
                  rut = 'A' || id,
                  password = '!',
                  token_version = token_version + 1
            WHERE activo = FALSE
              AND rut NOT LIKE 'A%'
              AND desactivado_en < now() - make_interval(months => $1)`,
          [inactivos],
        );
        this.logger.log(
          `Usuarios anonimizados (> ${inactivos} meses): ${r?.[1] ?? '?'}`,
        );
      }
    } catch (e) {
      this.logger.error('Error en la purga de retención', e as Error);
    }
    // Cada purga adicional va aparte: si una tabla falla, las demás se ejecutan igual.
    try {
      await this.purgarAdicionales();
    } finally {
      this.corriendo = false;
    }
  }

  private async purgarAdicionales() {
    const tareas: {
      nombre: string;
      env: string;
      defecto: number;
      sql: string;
    }[] = [
      {
        nombre: 'Sesiones (IP / navegador)',
        env: 'RETENCION_SESIONES_MESES',
        defecto: 6,
        sql: `DELETE FROM sesiones
               WHERE expira_en < now() - make_interval(months => $1)
                  OR revocada_en < now() - make_interval(months => $1)`,
      },
      {
        nombre: 'Mensajes de comunicaciones',
        env: 'RETENCION_MENSAJES_MESES',
        defecto: 12,
        sql: `DELETE FROM comunicacion_mensajes WHERE fecha < now() - make_interval(months => $1)`,
      },
      {
        nombre: 'Solicitudes de acceso (datos de la visita)',
        env: 'RETENCION_SOLICITUDES_ACCESO_MESES',
        defecto: 12,
        sql: `UPDATE solicitudes_acceso SET nombre_visita = NULL, rut = NULL, patente = NULL
               WHERE creado_en < now() - make_interval(months => $1)
                 AND (nombre_visita IS NOT NULL OR rut IS NOT NULL OR patente IS NOT NULL)`,
      },
      {
        nombre: 'Notificaciones',
        env: 'RETENCION_NOTIFICACIONES_MESES',
        defecto: 12,
        sql: `DELETE FROM notificaciones WHERE creado_en < now() - make_interval(months => $1)`,
      },
      {
        nombre: 'Solicitudes externas de eliminación cerradas',
        env: 'RETENCION_SOLICITUDES_ELIMINACION_MESES',
        defecto: 12,
        sql: `DELETE FROM solicitudes_eliminacion_cuenta
               WHERE fecha_recepcion < now() - make_interval(months => $1)
                 AND estado IN ('RESUELTA','RECHAZADA','PENDIENTE_TRANSFERENCIA')`,
      },
      {
        nombre: 'Solicitudes de eliminación no verificadas vencidas',
        env: 'RETENCION_SOLICITUDES_ELIMINACION_NO_VERIFICADAS_DIAS',
        defecto: 30,
        sql: `DELETE FROM solicitudes_eliminacion_cuenta
               WHERE fecha_recepcion < now() - make_interval(days => $1)
                 AND estado IN ('RECIBIDA','EN_VERIFICACION')`,
      },
      {
        nombre: 'Códigos OTP de eliminación vencidos',
        env: 'RETENCION_CODIGOS_ELIMINACION_DIAS',
        defecto: 1,
        sql: `UPDATE solicitudes_eliminacion_cuenta
                 SET codigo_hash = NULL, codigo_expira_en = NULL
               WHERE codigo_expira_en < now() - make_interval(days => $1)`,
      },
    ];
    for (const t of tareas) {
      const n = meses(process.env[t.env], t.defecto);
      if (!n) continue;
      try {
        const r = await this.ds.query(t.sql, [n]);
        this.logger.log(
          `${t.nombre}: tarea de retención (${n} unidades): ${r?.[1] ?? '?'}`,
        );
      } catch (e) {
        this.logger.error(`Error en la purga de «${t.nombre}»`, e as Error);
      }
    }
  }
}
