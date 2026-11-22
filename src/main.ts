import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { GlobalHttpExceptionFilter } from './common/filters/http-exception.filter';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { runPendingMigrations } from './database/run-migrations';

async function bootstrap() {
  // Migraciones automáticas (candado + fallo = no arrancar). Ver src/database/run-migrations.ts
  await runPendingMigrations();

  // === Zona horaria Chile ===
  process.env.TZ = 'America/Santiago';

  // === Manejo global de errores fuera del control de Nest ===
  process.on('unhandledRejection', (reason) => {
    console.error(' Unhandled Promise Rejection:', reason);
  });

  process.on('uncaughtException', (error) => {
    console.error(' Uncaught Exception:', error);
  });

  const app = await NestFactory.create(AppModule);

  // === CORS para Front y WebSockets ===
  const defaultOrigins = [
    'http://localhost:4200',
    'http://localhost:8100',
    'https://front-end-gestcond.onrender.com',
  ];
  const origins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : defaultOrigins;

  // === Cabeceras de seguridad ===
  app.use(helmet());

  // === Validación global de DTO (class-validator) ===
  app.useGlobalPipes(new ValidationPipe({ transform: true }));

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
    .setDescription('API REST para la administración del condominio.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  // Swagger solo fuera de producción (o si se habilita explícitamente)
  const swaggerEnabled =
    process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true';
  if (swaggerEnabled) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
  }

  // === Shutdown Hooks (Render a veces congela procesos) ===
  app.enableShutdownHooks();

  const PORT = process.env.PORT || 3000;
  await app.listen(PORT);

  console.log(`Servidor HTTP corriendo en puerto ${PORT}`);
  if (swaggerEnabled) console.log(`Swagger disponible en: http://localhost:${PORT}/api`);
}

bootstrap();
