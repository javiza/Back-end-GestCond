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
      const s = new JwtStrategy(cfg, { findActivoById: async () => ({ id: 1, rol: 'guardia' }) } as any, {} as any);
      await expect(s.validate(payload)).resolves.toMatchObject({ id: 1, rol: 'guardia' });
    });
    it('rechaza usuario desactivado', async () => {
      const s = new JwtStrategy(cfg, { findActivoById: async () => null } as any, {} as any);
      await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it('rechaza si el rol cambió desde que se emitió el token', async () => {
      const s = new JwtStrategy(cfg, { findActivoById: async () => ({ id: 1, rol: 'locatario' }) } as any, {} as any);
      await expect(s.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    describe('revalida condominio y guardia del token', () => {
      const usuarios: any = { findActivoById: async () => ({ id: 1, rol: 'guardia' }) };
      const bd = (filas: Record<string, any[]>): any => ({
        query: jest.fn(async (sql: string) => (sql.includes('usuario_condominio') ? filas.membresia : filas.guardia)),
      });
      const conTenant: any = { ...payload, condominio_id: 2, id_guardia: 5 };

      it('acepta si la membresía y el guardia siguen vigentes', async () => {
        const s = new JwtStrategy(cfg, usuarios, bd({ membresia: [{}], guardia: [{}] }));
        await expect(s.validate(conTenant)).resolves.toMatchObject({ condominio_id: 2, id_guardia: 5 });
      });
      it('rechaza si el usuario ya no es miembro activo del condominio del token', async () => {
        const s = new JwtStrategy(cfg, usuarios, bd({ membresia: [], guardia: [{}] }));
        await expect(s.validate(conTenant)).rejects.toBeInstanceOf(UnauthorizedException);
      });
      it('rechaza si el guardia fue dado de baja o no es del usuario/condominio', async () => {
        const s = new JwtStrategy(cfg, usuarios, bd({ membresia: [{}], guardia: [] }));
        await expect(s.validate(conTenant)).rejects.toBeInstanceOf(UnauthorizedException);
      });
      it('sin condominio en el token no consulta membresía', async () => {
        const db = bd({ membresia: [], guardia: [] });
        const s = new JwtStrategy(cfg, usuarios, db);
        await expect(s.validate(payload)).resolves.toMatchObject({ condominio_id: null, id_guardia: null });
        expect(db.query).not.toHaveBeenCalled();
      });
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
    it('acepta a un guardia y lo une SOLO a la sala de su condominio', () => {
      const c = mk({ token: jwt.sign({ sub: 1, rol: 'guardia', condominio_id: 7 }) });
      new RegistrosGateway(jwt).handleConnection(c);
      expect(c.join).toHaveBeenCalledTimes(1);
      expect(c.join).toHaveBeenCalledWith('condominio:7');
      expect(c.disconnect).not.toHaveBeenCalled();
    });
    it('desconecta a un guardia sin condominio', () => {
      const c = mk({ token: jwt.sign({ sub: 1, rol: 'guardia' }) });
      new RegistrosGateway(jwt).handleConnection(c);
      expect(c.disconnect).toHaveBeenCalled();
    });
  });
});
