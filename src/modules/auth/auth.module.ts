import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { SesionValidator } from './sesion-validator.service';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { requireJwtSecret } from './jwt-secret';
import { RegistroCondominioService } from './registro-condominio.service';


//  Módulo de Autenticación
//  Gestiona el login, la validación JWT y la seguridad basada en roles.
 
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true, // Permite acceder a variables de entorno en toda la app
    }),
    UsuariosModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        secret: requireJwtSecret(configService.get<string>('JWT_SECRET')),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN') || '12h',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, SesionValidator, RegistroCondominioService],
  exports: [AuthService, JwtModule, SesionValidator], // Exportado para uso en otros módulos (e.g. RolesGuard)
})
export class AuthModule {}
