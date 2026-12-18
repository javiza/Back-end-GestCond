import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { FlowClient } from './flow.client';
import { PurgaDatosService } from './purga-datos.service';
import { SuscripcionController } from './suscripcion.controller';
import { SuscripcionCron } from './suscripcion.cron';
import { SuscripcionInterceptor } from './suscripcion.interceptor';
import { SuscripcionService } from './suscripcion.service';

@Module({
  controllers: [SuscripcionController],
  providers: [
    FlowClient,
    SuscripcionService,
    PurgaDatosService,
    SuscripcionCron,
    { provide: APP_INTERCEPTOR, useClass: SuscripcionInterceptor },
  ],
  exports: [SuscripcionService, FlowClient],
})
export class SuscripcionModule implements OnModuleInit {
  constructor(private readonly flow: FlowClient) {}

  onModuleInit() {
    if (!this.flow.configurado) {
      new Logger('Suscripcion').warn(
        'FLOW_API_KEY/FLOW_SECRET_KEY no definidas: NO se exige tarjeta ni se cobra. ' +
          'Configúralas en producción para activar los cobros.',
      );
    }
  }
}
