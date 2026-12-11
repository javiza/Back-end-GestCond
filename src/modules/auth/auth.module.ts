import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { SesionValidator } from './sesion-validator.service';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { requireJwtSecret } from './jwt-secret';
import { RegistroCondominioService } from './registro-condominio.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

//  Módulo de Autenticación
//  Gestiona el login, la validación JWT y la seguridad basada en roles.

@Module({
  imports: [
    UsuariosModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: requireJwtSecret(configService.get<string>('JWT_SECRET')),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN') || '12h',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    SesionValidator,
    RegistroCondominioService,
    JwtAuthGuard,
  ],
  exports: [AuthService, JwtModule, SesionValidator, JwtAuthGuard], // Exportado para uso en otros módulos (e.g. RolesGuard)
})
export class AuthModule {}
