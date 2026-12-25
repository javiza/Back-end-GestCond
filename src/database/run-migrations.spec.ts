import { migracionRemotaBloqueada } from './run-migrations';

describe('migracionRemotaBloqueada', () => {
  const dev = { NODE_ENV: 'development', DB_HOST: 'db.proveedor.example' };

  it('bloquea en desarrollo contra una base remota', () => {
    expect(migracionRemotaBloqueada(dev)).toBe(true);
  });
  it('permite una base local', () => {
    expect(migracionRemotaBloqueada({ ...dev, DB_HOST: 'localhost' })).toBe(
      false,
    );
  });
  it('permite producción', () => {
    expect(migracionRemotaBloqueada({ ...dev, NODE_ENV: 'production' })).toBe(
      false,
    );
  });
  it('permite si se pide explícitamente', () => {
    expect(
      migracionRemotaBloqueada({ ...dev, ALLOW_REMOTE_MIGRATIONS: 'true' }),
    ).toBe(false);
  });
});
