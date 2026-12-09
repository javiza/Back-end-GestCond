import { DataSource } from 'typeorm';
import {
  RolUsuario,
  Usuario,
} from '../../modules/usuarios/entities/usuarios.entity';
import * as bcrypt from 'bcryptjs';

import 'dotenv/config';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v)
    throw new Error(
      `Falta la variable ${name} (no se usan contraseñas por defecto).`,
    );
  return v;
}

const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
  entities: [Usuario],
  synchronize: false,
});

async function seed() {
  await AppDataSource.initialize();
  const repo = AppDataSource.getRepository(Usuario);

  // Admin
  const admin = await repo.findOne({ where: { email: 'admin@correo.cl' } });
  if (!admin) {
    await repo.save(
      repo.create({
        nombre: 'Admin',
        rut: '11111111-1',
        email: 'admin@correo.cl',
        password: await bcrypt.hash(requireEnv('SEED_ADMIN_PASSWORD'), 10),
        rol: RolUsuario.ADMINISTRADOR,
      }),
    );
    console.log('Usuario administrador creado');
  } else {
    console.log('Usuario administrador ya existe');
  }

  // Guardia
  const guardia = await repo.findOne({ where: { email: 'guardia@correo.cl' } });
  if (!guardia) {
    await repo.save(
      repo.create({
        nombre: 'Guardia',
        rut: '22222222-2',
        email: 'guardia@correo.cl',
        password: await bcrypt.hash(requireEnv('SEED_GUARDIA_PASSWORD'), 10),
        rol: RolUsuario.GUARDIA,
      }),
    );
    console.log('Usuario guardia creado');
  } else {
    console.log('ℹUsuario guardia ya existe');
  }

  // Locatario
  const locatario = await repo.findOne({
    where: { email: 'locatario@correo.cl' },
  });
  if (!locatario) {
    await repo.save(
      repo.create({
        nombre: 'Locatario',
        rut: '33333333-3',
        email: 'locatario@correo.cl',
        password: await bcrypt.hash(requireEnv('SEED_LOCATARIO_PASSWORD'), 10),
        rol: RolUsuario.LOCATARIO,
      }),
    );
    console.log('Usuario locatario creado');
  } else {
    console.log('ℹUsuario locatario ya existe');
  }

  await AppDataSource.destroy();
  console.log('Seed completado correctamente');
}

seed().catch((err) => {
  console.error('Error ejecutando el seed:', err);
});
