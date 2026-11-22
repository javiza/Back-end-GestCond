import { UnauthorizedException, ValidationPipe, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { requireJwtSecret } from './jwt-secret';
import { JwtStrategy } from './jwt.strategy';
import { RolesGuard } from './roles.guard';
import { LoginDto } from './dto/login.dto';
import { RegistrosGateway } from '../registros-ingreso/registros.gateway';

const SECRET = 'x'.repeat(40);

describe('Endurecimiento de seguridad (Fase 0)', () => {
  it('rechaza JWT_SECRET ausente o corto', () => {
    expect(() => requireJwtSecret(undefined)).toThrow();
    expect(() => requireJwtSecret('corto')).toThrow();
    expect(requireJwtSecret(SECRET)).toBe(SECRET);
  });

  describe('JwtStrategy revalida contra la BD', () => {
    const cfg: any = { get: () => SECRET };
    const payload: any = { sub: 1, email: 'a@b.cl', rol: 'guardia', nombre: 'A' };

    it('acepta usuario activo con el mismo rol', async () => {
      const s = new JwtStrategy(cfg, { findActivoById: async () => ({ id: 1, rol: 'guardia' }) } as any);
      await expect(s.validate(payload)).resolves.toMatchObject({ id: 1, rol: 'guardia' });
    });
    it('rechaza usuario desactivado', async () => {
      const s = new JwtStrategy(cfg, { findActivoById: async () => null } as any);
      await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it('rechaza si el rol cambió desde que se emitió el token', async () => {
      const s = new JwtStrategy(cfg, { findActivoById: async () => ({ id: 1, rol: 'locatario' }) } as any);
      await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('ValidationPipe rechaza un login inválido', async () => {
    const pipe = new ValidationPipe({ transform: true });
    await expect(
      pipe.transform({ email: 'no-es-email', password: '' }, { type: 'body', metatype: LoginDto }),
    ).rejects.toBeDefined();
    await expect(
      pipe.transform({ email: 'a@b.cl', password: 'cualquiera' }, { type: 'body', metatype: LoginDto }),
    ).resolves.toBeDefined();
  });

  it('RolesGuard bloquea a un locatario en rutas de administrador', () => {
    const reflector = { getAllAndOverride: () => ['administrador'] } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    const ctx: any = {
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ user: { rol: 'locatario' } }) }),
    };
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  describe('WebSocket autenticado', () => {
    const jwt = new JwtService({ secret: SECRET });
    const mk = (auth: any) => {
      const client: any = { id: 'c1', handshake: { auth, headers: {} }, data: {}, join: jest.fn(), disconnect: jest.fn() };
      return client;
    };
    it('desconecta sin token', () => {
      const c = mk({});
      new RegistrosGateway(jwt).handleConnection(c);
      expect(c.disconnect).toHaveBeenCalled();
    });
    it('desconecta a un locatario', () => {
      const c = mk({ token: jwt.sign({ sub: 1, rol: 'locatario' }) });
      new RegistrosGateway(jwt).handleConnection(c);
      expect(c.disconnect).toHaveBeenCalled();
    });
    it('acepta a un guardia', () => {
      const c = mk({ token: jwt.sign({ sub: 1, rol: 'guardia' }) });
      new RegistrosGateway(jwt).handleConnection(c);
      expect(c.join).toHaveBeenCalledWith('general');
      expect(c.disconnect).not.toHaveBeenCalled();
    });
  });
});
