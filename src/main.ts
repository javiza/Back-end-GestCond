import './common/utils/timezone';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { GlobalHttpExceptionFilter } from './common/filters/http-exception.filter';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { esCaidaDeConexion } from './database/pg-conexion';
import { runPendingMigrations } from './database/run-migrations';
import { fabricaErroresValidacion } from './common/validation/mensajes-validacion';
import {
  origenesPermitidos,
  protegerCsrf,
  revisarConfigCookie,
} from './modules/auth/sesion-cookie';

// Una conexión a la base que se corta sola (ocurre en bases remotas) no debe tumbar el servidor:
// se registra y el pool abre otra. Cualquier otro error no controlado sí detiene el proceso.
process.on('uncaughtException', (err) => {
  if (esCaidaDeConexion(err)) {
    new Logger('Postgres').warn(
      `Conexión cortada por la base de datos: ${err.message}\n${err.stack ?? ''}`,
    );
    return;
  }
  new Logger('Proceso').error(err?.stack ?? String(err));
  process.exit(1);
});
process.on('unhandledRejection', (motivo) => {
  if (esCaidaDeConexion(motivo)) {
    new Logger('Postgres').warn(
      `Conexión cortada por la base de datos: ${(motivo as Error).message}`,
    );
    return;
  }
  new Logger('Proceso').error(String((motivo as Error)?.stack ?? motivo));
  process.exit(1);
});

async function bootstrap() {
  // Migraciones automáticas (candado + fallo = no arrancar). Ver src/database/run-migrations.ts
  await runPendingMigrations();

  const app = await NestFactory.create(AppModule, {
    rawBody: true, // firma HMAC del webhook de WhatsApp
  });

  // === CORS para Front y WebSockets ===
  const origins = origenesPermitidos();

  // Detrás de un proxy (Render, Nginx...) define TRUST_PROXY=1 para que los límites de intentos
  // se cuenten por la IP de cada visitante y no por la del proxy.
  const saltos = Number(process.env.TRUST_PROXY);
  if (saltos > 0) app.getHttpAdapter().getInstance().set('trust proxy', saltos);

  // === Cabeceras de seguridad ===
  app.use(helmet());

  // === Validación global de DTO (class-validator) ===
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true, // descarta propiedades que no están en el DTO
      forbidNonWhitelisted: true, // y responde 400 si llegan
      exceptionFactory: fabricaErroresValidacion, // mensajes de validación en español
    }),
  );

  // === CSRF: la sesión va en cookie, así que las peticiones que modifican datos deben venir de un origen permitido ===
  app.use(protegerCsrf(origins));

  app.enableCors({
    origin: origins,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

  // === Adaptador WebSocket ===
  app.useWebSocketAdapter(new IoAdapter(app));

  // === Filtro Global de Excepciones HTTP ===
  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  // === Documentación Swagger ===
  const config = new DocumentBuilder()
    .setTitle('Gestión Condominio Habitacional API')
    .setDescription('API REST para la administración de la comunidad.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  // Swagger es opt-in: solo con NODE_ENV=development/test o SWAGGER_ENABLED=true. Si NODE_ENV falta
  // o está mal escrito en el servidor, queda apagado (antes quedaba expuesto).
  const swaggerEnabled =
    ['development', 'test'].includes(process.env.NODE_ENV ?? '') ||
    process.env.SWAGGER_ENABLED === 'true';
  if (swaggerEnabled) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
  }

  // === Shutdown Hooks (Render a veces congela procesos) ===
  app.enableShutdownHooks();

  const PORT = process.env.PORT || 3000;
  await app.listen(PORT);

  const logger = new Logger('Bootstrap');
  logger.log(`Servidor HTTP corriendo en puerto ${PORT}`);
  const cookie = revisarConfigCookie(origins);
  logger.log(
    `Cookie de sesión: httpOnly, Secure=${cookie.secure}, SameSite=${cookie.sameSite}` +
      (cookie.domain ? `, Domain=${cookie.domain}` : ''),
  );
  cookie.advertencias.forEach((a) => logger.warn(a));
  if (swaggerEnabled)
    logger.log(`Swagger disponible en: http://localhost:${PORT}/api`);
}

// Si el arranque falla (p. ej. migraciones), el proceso debe terminar con error: nunca quedar vivo sin servir.
bootstrap().catch((err) => {
  new Logger('Bootstrap').error(
    `No se pudo iniciar el servidor: ${err?.stack ?? err}`,
  );
  process.exit(1);
});
