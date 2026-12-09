import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SuscripcionService } from './suscripcion.service';

@Injectable()
export class SuscripcionCron {
  private readonly logger = new Logger(SuscripcionCron.name);
  private corriendo = false;

  constructor(private readonly service: SuscripcionService) {}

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
}
