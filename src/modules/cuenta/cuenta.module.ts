import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';
import { CuentaController, RecuperacionController } from './cuenta.controller';
import { CuentaService } from './cuenta.service';
import { DerechosService } from './derechos.service';
import { DerechosAdminController } from './derechos-admin.controller';
import { DerechosAdminService } from './derechos-admin.service';
import { RetencionCron } from './retencion.cron';
import { SuscripcionModule } from '../suscripcion/suscripcion.module';
import { EliminacionService } from './eliminacion.service';
import { PoliticaService } from './politica.service';
import { TutorialService } from './tutorial.service';
import { RecuperacionService } from './recuperacion.service';

/** Datos y contraseña de la propia cuenta, y recuperación de contraseña por correo. */
@Module({
  imports: [
    AuthModule,
    UsuariosModule,
    ComunicacionesModule,
    SuscripcionModule,
  ],
  controllers: [
    RecuperacionController,
    CuentaController,
    DerechosAdminController,
  ],
  providers: [
    CuentaService,
    PoliticaService,
    TutorialService,
    RecuperacionService,
    DerechosService,
    DerechosAdminService,
    EliminacionService,
    RetencionCron,
  ],
})
export class CuentaModule {}
