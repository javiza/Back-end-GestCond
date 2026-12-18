import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PurgaDatosService } from './purga-datos.service';
import { SuscripcionService } from './suscripcion.service';

@Injectable()
export class SuscripcionCron {
  private readonly logger = new Logger(SuscripcionCron.name);
  private corriendo = false;

  private purgando = false;

  constructor(
    private readonly service: SuscripcionService,
    private readonly purga: PurgaDatosService,
  ) {}

  // Cada hora: cobra fines de prueba, renovaciones mensuales y reintentos de cobros rechazados.
  @Cron(CronExpression.EVERY_HOUR)
  async cobrar() {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      const n = await this.service.procesarVencimientos();
      if (n) this.logger.log(`Suscripciones procesadas: ${n}`);
    } catch (e) {
      this.logger.error('Error en el cobro programado', e as Error);
    } finally {
      this.corriendo = false;
    }
  }

  // Una vez al día: borra los condominios que siguen sin pagar tras el plazo de retención.
  @Cron('0 30 3 * * *', { timeZone: 'America/Santiago' })
  async purgarVencidos() {
    if (this.purgando) return;
    this.purgando = true;
    try {
      const n = await this.purga.purgarVencidos();
      if (n) this.logger.warn(`Condominios eliminados por falta de pago: ${n}`);
    } catch (e) {
      this.logger.error('Error en la purga por falta de pago', e as Error);
    } finally {
      this.purgando = false;
    }
  }
}
