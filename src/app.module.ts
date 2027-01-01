import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsuariosModule } from './modules/usuarios/usuarios.module';
import { AuthModule } from './modules/auth/auth.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { VehiculosModule } from './modules/vehiculo/vehiculo.module';
import { RondasModule } from './modules/ronda/ronda.module';
import { CasasModule } from './modules/casas/casas.module';
import { ReportesModule } from './modules/reportes/reportes.module';
import { RegistrosIngresosModule } from './modules/registros-ingreso/registros-ingreso.module';
import { PersonalInternoModule } from './modules/personal-interno/personal-interno.module';
import { EmpresasContratistasModule } from './modules/empresas-contratistas/empresas-contratistas.module';
import { KafkaModule } from './kafka/kafka.module';
import { AutorizacionQRModule } from './modules/autorizacion_qr/autorizacion_qr.module';
import { GuardiasModule } from './modules/guardias/guardias.module';
import { ResidentesModule } from './modules/residentes/residentes.module';
import { TurnosModule } from './modules/turnos/turnos.module';
import { TrabajosModule } from './modules/trabajos/trabajos.module';
import { AuditoriaModule } from './modules/auditoria/auditoria.module';
import { ScheduleModule } from '@nestjs/schedule';
import { RegistroIngresosAdminModule } from './modules/registro-ingresos-admin/registro-ingresos-admin.module';
import { HealthModule } from './common/health/health.module';
import { FamiliaresModule } from './modules/familiares/familiares.module';
import { SesionesModule } from './modules/sesiones/sesiones.module';
import { AccesoModule } from './modules/acceso/acceso.module';
import { ComprobantesModule } from './modules/comprobantes/comprobantes.module';
import { SuscripcionModule } from './modules/suscripcion/suscripcion.module';
import { ComunicacionesModule } from './modules/comunicaciones/comunicaciones.module';
import { CuentaModule } from './modules/cuenta/cuenta.module';
import { TerminologiaModule } from './modules/terminologia/terminologia.module';
import { ComunidadModule } from './modules/comunidad/comunidad.module';
import { POOL_EXTRA, poolErrorHandler } from './database/pg-conexion';
@Module({
  imports: [
    ScheduleModule.forRoot(),

    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DB_HOST'),
        port: parseInt(configService.get<string>('DB_PORT', '5432'), 10),
        username: configService.get<string>('DB_USERNAME'),
        password: configService.get<string>('DB_PASSWORD'),
        database: configService.get<string>('DB_DATABASE'),
        autoLoadEntities: true,
        synchronize: false,

        //  Evita caídas y mejora reconexión con Render
        extra: POOL_EXTRA,
        poolErrorHandler,
        retryAttempts: 15,
        retryDelay: 3000,
        keepConnectionAlive: true,

        // DB_SSL=false para BD local sin SSL. DB_SSL_REJECT_UNAUTHORIZED=true para validar el
        // certificado (recomendado en producción si el proveedor lo permite).
        ssl:
          configService.get<string>('DB_SSL') === 'false'
            ? false
            : {
                rejectUnauthorized:
                  configService.get<string>('DB_SSL_REJECT_UNAUTHORIZED') ===
                  'true',
              },

        logging: false,
      }),
    }),

    // Límite de peticiones global; los endpoints sensibles lo ajustan con @Throttle (ver auth.controller).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),

    KafkaModule,

    UsuariosModule,
    AuthModule,
    AnalyticsModule,
    TrabajosModule,
    VehiculosModule,
    RondasModule,
    CasasModule,
    ReportesModule,
    RegistrosIngresosModule,
    PersonalInternoModule,
    EmpresasContratistasModule,
    AuditoriaModule,
    AutorizacionQRModule,
    GuardiasModule,
    ResidentesModule,
    TurnosModule,
    RegistroIngresosAdminModule,
    HealthModule,
    FamiliaresModule,
    SesionesModule,
    AccesoModule,
    SuscripcionModule,
    ComprobantesModule,
    ComunicacionesModule,
    CuentaModule,
    TerminologiaModule,
    ComunidadModule,
  ],
  providers: [
    // Aplica rate limiting a toda la API; @Throttle de login/registro define límites más estrictos.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
