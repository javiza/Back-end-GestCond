import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';
import { MercadoPagoClient } from './mercadopago.client';
import { PurgaDatosService } from './purga-datos.service';
import { SuscripcionController } from './suscripcion.controller';
import { SuscripcionCron } from './suscripcion.cron';
import { SuscripcionInterceptor } from './suscripcion.interceptor';
import { SuscripcionService } from './suscripcion.service';

@Module({
  imports: [ComunicacionesModule],
  controllers: [SuscripcionController],
  providers: [
    MercadoPagoClient,
    SuscripcionService,
    PurgaDatosService,
    SuscripcionCron,
    { provide: APP_INTERCEPTOR, useClass: SuscripcionInterceptor },
  ],
  exports: [SuscripcionService],
})
export class SuscripcionModule implements OnModuleInit {
  constructor(private readonly mp: MercadoPagoClient) {}

  onModuleInit() {
    if (!this.mp.configurado) {
      new Logger('Suscripcion').warn(
        'MP_ACCESS_TOKEN no definido: NO se cobra ni se corta a nadie. ' +
          'Configúralas en producción para activar los cobros.',
      );
    }
  }
}
