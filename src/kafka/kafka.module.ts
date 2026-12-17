import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientKafka } from '@nestjs/microservices';
import { EMPTY } from 'rxjs';

export const KAFKA_SERVICE = 'KAFKA_SERVICE';

/**
 * Productor Kafka compartido por todo el backend.
 *
 * - USE_KAFKA=true  -> publica eventos en KAFKA_BROKER (por defecto localhost:9092).
 * - cualquier otro valor -> cliente "nulo": emit() no hace nada y no se intenta ninguna conexión
 *   (útil en Render o en local cuando no hay Kafka levantado).
 *
 * La configuración se lee con ConfigService al crear el proveedor, es decir, cuando el .env
 * ya está cargado (antes se leía al importar el archivo y KAFKA_BROKER se ignoraba).
 */
@Global()
@Module({
  providers: [
    {
      provide: KAFKA_SERVICE,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ClientKafka => {
        const logger = new Logger('Kafka');

        if (config.get<string>('USE_KAFKA') !== 'true') {
          logger.log(
            'Kafka desactivado (USE_KAFKA distinto de "true"): los eventos no se publican.',
          );
          return {
            emit: () => EMPTY,
            connect: () => Promise.resolve(),
            close: () => Promise.resolve(),
          } as unknown as ClientKafka;
        }

        const brokers = (config.get<string>('KAFKA_BROKER') || 'localhost:9092')
          .split(',')
          .map((b) => b.trim())
          .filter(Boolean);
        logger.log(`Kafka activado. Brokers: ${brokers.join(', ')}`);

        // Kafka administrado (Confluent, Redpanda Cloud, Aiven...) exige TLS + SASL.
        // Sin estas variables se conserva el comportamiento anterior (sin TLS ni auth).
        const ssl = config.get<string>('KAFKA_SSL') === 'true';
        const mechanism = (
          config.get<string>('KAFKA_SASL_MECHANISM') || ''
        ).toLowerCase();
        const username = config.get<string>('KAFKA_USERNAME') || '';
        const password = config.get<string>('KAFKA_PASSWORD') || '';
        const sasl =
          mechanism && username && password
            ? ({ mechanism, username, password } as any)
            : undefined;
        if (sasl) logger.log(`Kafka con SASL (${mechanism}).`);

        return new ClientKafka({
          client: {
            clientId: 'condominio-backend',
            brokers,
            ...(ssl ? { ssl: true } : {}),
            ...(sasl ? { sasl } : {}),
            // Si Kafka arranca un poco después que el backend, kafkajs reintenta ~1 minuto.
            retry: { initialRetryTime: 300, retries: 12 },
          },
          producerOnlyMode: true,
        });
      },
    },
  ],
  exports: [KAFKA_SERVICE],
})
export class KafkaModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Kafka');

  constructor(@Inject(KAFKA_SERVICE) private readonly kafka: ClientKafka) {}

  // Conecta en segundo plano para ver el error al arrancar, sin bloquear el inicio de la API.
  onModuleInit() {
    this.kafka.connect().catch((e: any) => {
      this.logger.error(
        `No se pudo conectar con Kafka: ${e?.message}. Reinicia el backend cuando Kafka esté arriba.`,
      );
    });
  }

  async onApplicationShutdown() {
    await this.kafka.close();
  }
}
