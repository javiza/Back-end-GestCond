import 'dotenv/config';
import { DataSource } from 'typeorm';
import { POOL_EXTRA, poolErrorHandler } from './database/pg-conexion';

/**
 * DataSource SOLO para el CLI de migraciones (no lo usa la aplicación).
 * Lee las mismas variables DB_* del .env.
 */
export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  ssl:
    process.env.DB_SSL === 'false'
      ? false
      : {
          rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true',
        },
  synchronize: false,
  extra: POOL_EXTRA,
  poolErrorHandler,
  migrations: [__dirname + '/database/migrations-contract/*{.ts,.js}'],
  migrationsTableName: 'typeorm_migrations_contract',
  migrationsTransactionMode: 'each',
});
