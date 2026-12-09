import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { WhatsAppService } from '../acceso/whatsapp.service';
import { ComunicacionesController } from './comunicaciones.controller';
import { ComunicacionesConfigService } from './comunicaciones-config.service';
import { MailService } from './mail.service';
import { CorreoEntranteService } from './correo-entrante.service';
import { MensajesService } from './mensajes.service';

/** Correo (SMTP/IMAP) y WhatsApp de cada condominio. */
@Module({
  imports: [AuditoriaModule],
  controllers: [ComunicacionesController],
  providers: [
    ComunicacionesConfigService,
    MailService,
    CorreoEntranteService,
    MensajesService,
    WhatsAppService,
  ],
  exports: [
    ComunicacionesConfigService,
    MailService,
    MensajesService,
    WhatsAppService,
  ],
})
export class ComunicacionesModule {}
