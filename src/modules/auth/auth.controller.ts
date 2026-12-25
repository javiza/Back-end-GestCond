import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  borrarCookieSesion,
  entregarSesion,
  tokenDePeticion,
} from './sesion-cookie';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RevocarDto } from './dto/revocar.dto';
import { CambiarCondominioDto } from './dto/cambiar-condominio.dto';
import { RegistroCondominioDto } from './dto/registro-condominio.dto';
import { RegistroCondominioService } from './registro-condominio.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermitirSinSuscripcion } from '../suscripcion/permitir-sin-suscripcion.decorator';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';

/**
 * Controlador de Autenticación
 * Maneja el inicio de sesión y validación del token JWT.
 */
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly registroService: RegistroCondominioService,
  ) {}

  // Iniciar sesión
  // Valida las credenciales y genera un token JWT con rol, email e ID.

  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) // 5 intentos/min por IP
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Iniciar sesión y obtener un JWT',
    description:
      'Autentica al usuario y retorna un token JWT junto a los datos del usuario autenticado.',
  })
  @ApiResponse({
    status: 200,
    description: 'Usuario autenticado correctamente',
    schema: {
      example: {
        access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
        user: {
          id: 1,
          nombre: 'Juan Pérez',
          email: 'juan@correo.cl',
          rol: 'administrador',
        },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Credenciales inválidas' })
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return entregarSesion(req, res, await this.authService.login(loginDto));
  }

  // Cambiar de condominio (personas con casa en más de un condominio): emite una sesión nueva.
  @Post('cambiar-condominio')
  @PermitirSinSuscripcion()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cambiar el condominio de la sesión' })
  async cambiarCondominio(
    @Body() dto: CambiarCondominioDto,
    @Req() req: Request & { user?: any },
    @Res({ passthrough: true }) res: Response,
  ) {
    const usuarioId = Number(req.user?.sub ?? req.user?.id ?? req.user?.userId);
    return entregarSesion(
      req,
      res,
      await this.authService.cambiarCondominio(usuarioId, dto.condominio_id),
    );
  }

  // Cerrar sesión: borra la cookie httpOnly (el JavaScript de la página no puede hacerlo).
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cerrar sesión (borra la cookie de sesión)' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Revoca JWT web y nativo mediante token_version; nunca acepta un ID de usuario del cliente.
    await this.authService.revocarSesion(tokenDePeticion(req));
    borrarCookieSesion(res);
    return { message: 'Sesión cerrada y revocada' };
  }

  // Completa un cierre de sesión hecho sin señal. No toca la cookie: puede haber otra sesión abierta.
  @Post('revocar')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revocar una sesión cerrada sin conexión' })
  async revocar(@Body() dto: RevocarDto) {
    await this.authService.revocarPendiente(dto.token);
    return { message: 'ok' };
  }

  // Registro de un nuevo condominio (público)
  // Crea el condominio, su administrador, la membresía y una suscripción de prueba.
  @Post('registro-condominio')
  @Throttle({ default: { limit: 5, ttl: 600_000 } }) // 5 registros / 10 min por IP
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Registrar un nuevo condominio y su administrador',
    description:
      'Endpoint público. Crea el condominio (tenant), el usuario administrador, su membresía y una suscripción TRIAL. Devuelve un JWT listo para usar.',
  })
  @ApiResponse({ status: 201, description: 'Condominio registrado' })
  @ApiResponse({ status: 409, description: 'RUT o correo ya registrado' })
  async registrarCondominio(
    @Body() dto: RegistroCondominioDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return entregarSesion(req, res, await this.registroService.registrar(dto));
  }

  // Perfil del usuario autenticado
  // Retorna la información contenida en el token JWT (id, email, rol).

  @Get('me')
  @PermitirSinSuscripcion()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Obtener perfil del usuario autenticado',
    description:
      'Requiere un token JWT válido. Retorna los datos del usuario actual extraídos del payload del token.',
  })
  @ApiResponse({
    status: 200,
    description: 'Datos del usuario autenticado',
    schema: {
      example: {
        id: 1,
        email: 'usuario@correo.cl',
        rol: 'guardia',
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado' })
  getProfile(@Req() req) {
    return this.authService.getPerfil(req.user);
  }

  // Verificar token
  // Endpoint opcional para validar un token JWT desde el front (Angular/Ionic).

  @Get('verify')
  @PermitirSinSuscripcion()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Verificar validez del token JWT',
    description:
      'Permite al frontend comprobar si el token actual sigue siendo válido (por ejemplo, al recargar la app).',
  })
  @ApiResponse({
    status: 200,
    description: 'Token válido',
    schema: {
      example: { message: 'Token válido', user: { id: 2, rol: 'locatario' } },
    },
  })
  @ApiResponse({ status: 401, description: 'Token inválido o expirado' })
  verifyToken(@Req() req) {
    return { message: 'Token válido', user: req.user };
  }
}
