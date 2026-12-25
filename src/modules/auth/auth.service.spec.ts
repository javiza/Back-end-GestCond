import {
  ForbiddenException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

// Envuelve compare para poder contar las llamadas, sin cambiar su comportamiento real.
jest.mock('bcryptjs', () => {
  const real = jest.requireActual('bcryptjs');
  return { ...real, compare: jest.fn(real.compare) };
});
const compare = bcrypt.compare as unknown as jest.Mock;

process.env.JWT_SECRET = 'k'.repeat(48);

describe('AuthService.login', () => {
  const jwt = new JwtService({ secret: 'x'.repeat(40) });
  const hash = bcrypt.hashSync('Clave-valida-1!', 4);

  const usuario = (extra: Record<string, any> = {}) => ({
    id: 1,
    nombre: 'Ana',
    email: 'a@b.cl',
    rol: 'administrador',
    activo: true,
    password: hash,
    token_version: 7,
    ...extra,
  });

  const crear = (
    opts: { user?: any; membresia?: any[]; dbError?: boolean } = {},
  ) => {
    const usuarios: any = {
      findByEmail: jest.fn(async () => opts.user ?? null),
      findGuardiaByUsuarioId: jest.fn(async () => null),
    };
    const db: any = {
      query: jest.fn(async () => {
        if (opts.dbError) throw new Error('db caída');
        return opts.membresia ?? [{ condominio_id: 3 }];
      }),
    };
    return { service: new AuthService(usuarios, jwt, db), db };
  };

  it('firma el token con condominio_id y token_version', async () => {
    const { service } = crear({ user: usuario() });
    const res = await service.login({
      email: 'a@b.cl',
      password: 'Clave-valida-1!',
    });
    const p: any = jwt.decode(res.access_token);
    expect(p).toMatchObject({ sub: 1, condominio_id: 3, tv: 7 });
  });

  it('correo inexistente: responde igual que una clave mala y gasta un bcrypt.compare', async () => {
    compare.mockClear();
    const { service } = crear({ user: null });
    await expect(
      service.login({ email: 'no@existe.cl', password: 'x' }),
    ).rejects.toThrow(new UnauthorizedException('Credenciales inválidas'));
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it('usuario inactivo: mismo mensaje y también compara', async () => {
    compare.mockClear();
    const { service } = crear({ user: usuario({ activo: false }) });
    await expect(
      service.login({ email: 'a@b.cl', password: 'Clave-valida-1!' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it('si falla la consulta del condominio, el login falla (no emite token con condominio null)', async () => {
    const { service } = crear({ user: usuario(), dbError: true });
    await expect(
      service.login({ email: 'a@b.cl', password: 'Clave-valida-1!' }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('un usuario sin membresía activa recibe 403', async () => {
    const { service } = crear({ user: usuario(), membresia: [] });
    await expect(
      service.login({ email: 'a@b.cl', password: 'Clave-valida-1!' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('la consulta del condominio principal excluye condominios SUSPENDIDO e INACTIVO', async () => {
    const { service, db } = crear({ user: usuario() });
    await service.login({ email: 'a@b.cl', password: 'Clave-valida-1!' });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('c.estado <> ALL');
    expect(params[1]).toEqual(
      expect.arrayContaining(['SUSPENDIDO', 'INACTIVO']),
    );
  });

  it('super_admin entra sin condominio y sin consultar membresías', async () => {
    const { service, db } = crear({ user: usuario({ rol: 'super_admin' }) });
    const res = await service.login({
      email: 'a@b.cl',
      password: 'Clave-valida-1!',
    });
    expect(res.user.condominio_id).toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});
