import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { ComunicacionesModule } from '../comunicaciones/comunicaciones.module';
import { CuentaController, RecuperacionController } from './cuenta.controller';
import { CuentaService } from './cuenta.service';
import { DerechosService } from './derechos.service';
import { RetencionCron } from './retencion.cron';
import { RecuperacionService } from './recuperacion.service';

/** Datos y contraseña de la propia cuenta, y recuperación de contraseña por correo. */
@Module({
  imports: [AuthModule, UsuariosModule, ComunicacionesModule],
  controllers: [RecuperacionController, CuentaController],
  providers: [CuentaService, RecuperacionService, DerechosService, RetencionCron],
})
export class CuentaModule {}
