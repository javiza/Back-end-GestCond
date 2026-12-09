import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { RegistrosIngresosModule } from '../registros-ingreso/registros-ingreso.module';
import { AutorizacionQRModule } from '../autorizacion_qr/autorizacion_qr.module';
import {
  CasaContacto,
  CondominioAccesoConfig,
  SolicitudAcceso,
  SolicitudAccesoEvento,
  SolicitudAccesoNotificacion,
} from './entities/acceso.entities';
import { AccesoConfigService } from './acceso-config.service';
import { CasaContactosService } from './casa-contactos.service';
import { SolicitudesAccesoService } from './solicitudes-acceso.service';
import { TrabajosModule } from '../trabajos/trabajos.module';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';
import {
  AccesoAdminController,
  AccesoGuardiaController,
  WhatsAppWebhookController,
} from './acceso.controller';

/** Procedimientos de contingencia de acceso por condominio. Reutiliza registros, QR y auditoría. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      CondominioAccesoConfig,
      CasaContacto,
      SolicitudAcceso,
      SolicitudAccesoEvento,
      SolicitudAccesoNotificacion,
    ]),
    AuthModule,
    AuditoriaModule,
    RegistrosIngresosModule,
    AutorizacionQRModule,
    ComunicacionesModule,
    TrabajosModule,
  ],
  controllers: [
    AccesoAdminController,
    AccesoGuardiaController,
    WhatsAppWebhookController,
  ],
  providers: [
    AccesoConfigService,
    CasaContactosService,
    SolicitudesAccesoService,
  ],
  exports: [AccesoConfigService],
})
export class AccesoModule {}
