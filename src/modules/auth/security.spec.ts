import {
  UnauthorizedException,
  ValidationPipe,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { requireJwtSecret } from './jwt-secret';
import { JwtStrategy } from './strategies/jwt.strategy';
import { SesionValidator } from './sesion-validator.service';
import { RolesGuard } from './guards/roles.guard';
import { LoginDto } from './dto/login.dto';
import { CreateUsuarioDto } from '../usuarios/dto/create-usuario.dto';
import { RegistrosGateway } from '../registros-ingreso/registros.gateway';

const SECRET = 'x'.repeat(40);

/** Estrategia real con el validador real; solo la base y el servicio de usuarios son dobles. */
const estrategia = (cfg: any, usuarios: any, db: any) =>
  new JwtStrategy(cfg, new SesionValidator(usuarios, db));

describe('Endurecimiento de seguridad (Fase 0)', () => {
  it('rechaza JWT_SECRET ausente o corto', () => {
    expect(() => requireJwtSecret(undefined)).toThrow();
    expect(() => requireJwtSecret('corto')).toThrow();
    expect(requireJwtSecret(SECRET)).toBe(SECRET);
  });

  describe('JwtStrategy revalida contra la BD', () => {
    const cfg: any = { get: () => SECRET };
    const payload: any = {
      sub: 1,
      email: 'a@b.cl',
      rol: 'guardia',
      nombre: 'A',
      tv: 0,
    };

    it('acepta usuario activo con el mismo rol', async () => {
      const s = estrategia(
        cfg,
        {
          findActivoById: async () => ({
            id: 1,
            rol: 'guardia',
            token_version: 0,
          }),
        } as any,
        { query: async () => [{}] } as any,
      );
      await expect(
        s.validate({ ...payload, condominio_id: 2 }),
      ).resolves.toMatchObject({ id: 1, rol: 'guardia' });
    });
    it('rechaza usuario desactivado', async () => {
      const s = estrategia(
        cfg,
        { findActivoById: async () => null } as any,
        {} as any,
      );
      await expect(s.validate(payload)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
    it('rechaza si el rol cambió desde que se emitió el token', async () => {
      const s = estrategia(
        cfg,
        {
          findActivoById: async () => ({
            id: 1,
            rol: 'locatario',
            token_version: 0,
          }),
        } as any,
        {} as any,
      );
      await expect(s.validate(payload)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    describe('revalida condominio y guardia del token', () => {
      const usuarios: any = {
        findActivoById: async () => ({
          id: 1,
          rol: 'guardia',
          token_version: 0,
        }),
      };
      const bd = (filas: Record<string, any[]>): any => ({
        query: jest.fn(async (sql: string) =>
          sql.includes('usuario_condominio') ? filas.membresia : filas.guardia,
        ),
      });
      const conTenant: any = { ...payload, condominio_id: 2, id_guardia: 5 };

      it('acepta si la membresía y el guardia siguen vigentes', async () => {
        const s = estrategia(
          cfg,
          usuarios,
          bd({ membresia: [{}], guardia: [{}] }),
        );
        await expect(s.validate(conTenant)).resolves.toMatchObject({
          condominio_id: 2,
          id_guardia: 5,
        });
      });
      it('rechaza si el usuario ya no es miembro activo del condominio del token', async () => {
        const s = estrategia(
          cfg,
          usuarios,
          bd({ membresia: [], guardia: [{}] }),
        );
        await expect(s.validate(conTenant)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
      });
      it('rechaza si el guardia fue dado de baja o no es del usuario/condominio', async () => {
        const s = estrategia(
          cfg,
          usuarios,
          bd({ membresia: [{}], guardia: [] }),
        );
        await expect(s.validate(conTenant)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
      });
      it('un usuario que no es super_admin no puede operar con un token sin condominio', async () => {
        const db = bd({ membresia: [], guardia: [] });
        const s = estrategia(cfg, usuarios, db);
        await expect(s.validate(payload)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
        expect(db.query).not.toHaveBeenCalled();
      });
    });

    describe('estado del condominio', () => {
      const usuarios: any = {
        findActivoById: async () => ({
          id: 1,
          rol: 'administrador',
          token_version: 0,
        }),
      };
      const token: any = {
        sub: 1,
        email: 'a@b.cl',
        rol: 'administrador',
        nombre: 'A',
        tv: 0,
        condominio_id: 2,
      };

      it('consulta la membresía excluyendo condominios SUSPENDIDO e INACTIVO', async () => {
        const db: any = { query: jest.fn(async () => [{}]) };
        await estrategia(cfg, usuarios, db).validate(token);
        const [sql, params] = db.query.mock.calls[0];
        expect(sql).toContain('c.estado <> ALL');
        expect(params[2]).toEqual(
          expect.arrayContaining(['SUSPENDIDO', 'INACTIVO']),
        );
      });
      it('rechaza si el condominio está bloqueado (la consulta no devuelve filas)', async () => {
        const db: any = { query: async () => [] };
        await expect(
          estrategia(cfg, usuarios, db).validate(token),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      });
    });

    describe('token_version', () => {
      const usuarios = (tv: number | undefined): any => ({
        findActivoById: async () => ({
          id: 1,
          rol: 'guardia',
          token_version: tv,
        }),
      });
      const conTenant: any = { ...payload, condominio_id: 2 };
      const bd: any = { query: async () => [{}] };

      it('rechaza un token emitido con una versión anterior', async () => {
        const s = estrategia(cfg, usuarios(3), bd);
        await expect(
          s.validate({ ...conTenant, tv: 2 }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      });
      it('rechaza un token sin versión (emitido antes de este cambio)', async () => {
        const s = estrategia(cfg, usuarios(0), bd);
        const sinTv: any = { ...conTenant };
        delete sinTv.tv;
        await expect(s.validate(sinTv)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
      });
      it('acepta un token con la versión vigente', async () => {
        const s = estrategia(cfg, usuarios(3), bd);
        await expect(
          s.validate({ ...conTenant, tv: 3 }),
        ).resolves.toMatchObject({ id: 1 });
      });
    });

    describe('super_admin', () => {
      const superAdmin: any = {
        sub: 9,
        email: 's@b.cl',
        rol: 'super_admin',
        nombre: 'S',
        tv: 1,
      };
      const usuarios: any = {
        findActivoById: async () => ({
          id: 9,
          rol: 'super_admin',
          token_version: 1,
        }),
      };

      it('se acepta sin condominio y sin consultar membresía', async () => {
        const db: any = { query: jest.fn() };
        const s = estrategia(cfg, usuarios, db);
        await expect(s.validate(superAdmin)).resolves.toMatchObject({
          rol: 'super_admin',
          condominio_id: null,
        });
        expect(db.query).not.toHaveBeenCalled();
      });
      it('ignora un condominio_id forzado en el token', async () => {
        const db: any = { query: jest.fn() };
        const s = estrategia(cfg, usuarios, db);
        await expect(
          s.validate({ ...superAdmin, condominio_id: 4 }),
        ).resolves.toMatchObject({ condominio_id: null });
      });
    });
  });

  describe('ValidationPipe estricto', () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    it('rechaza propiedades que no están en el DTO', async () => {
      await expect(
        pipe.transform(
          { email: 'a@b.cl', password: 'x', rol: 'super_admin' },
          { type: 'body', metatype: LoginDto },
        ),
      ).rejects.toBeDefined();
    });
    it('super_admin no se puede asignar al crear un usuario', async () => {
      const base = {
        nombre: 'A',
        rut: '11111111-1',
        email: 'a@b.cl',
        password: 'Abcdef1!',
      };
      await expect(
        pipe.transform(
          { ...base, rol: 'super_admin' },
          { type: 'body', metatype: CreateUsuarioDto },
        ),
      ).rejects.toBeDefined();
      await expect(
        pipe.transform(
          { ...base, rol: 'guardia' },
          { type: 'body', metatype: CreateUsuarioDto },
        ),
      ).resolves.toBeDefined();
    });
  });

  it('ValidationPipe rechaza un login inválido', async () => {
    const pipe = new ValidationPipe({ transform: true });
    await expect(
      pipe.transform(
        { email: 'no-es-email', password: '' },
        { type: 'body', metatype: LoginDto },
      ),
    ).rejects.toBeDefined();
    await expect(
      pipe.transform(
        { email: 'a@b.cl', password: 'cualquiera' },
        { type: 'body', metatype: LoginDto },
      ),
    ).resolves.toBeDefined();
  });

  it('RolesGuard bloquea a un locatario en rutas de administrador', () => {
    const reflector = {
      getAllAndOverride: () => ['administrador'],
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    const ctx: any = {
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({
        getRequest: () => ({ user: { rol: 'locatario' } }),
      }),
    };
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  describe('WebSocket autenticado', () => {
    const jwt = new JwtService({ secret: SECRET });
    const validador = (rol: string) =>
      new SesionValidator(
        {
          findActivoById: async () => ({ id: 1, rol, token_version: 0 }),
        } as any,
        { query: async () => [{}] } as any,
      );
    const base = { sub: 1, email: 'a@b.cl', nombre: 'A', tv: 0 };
    const mk = (auth: any) => {
      const client: any = {
        id: 'c1',
        handshake: { auth, headers: {} },
        data: {},
        join: jest.fn(),
        disconnect: jest.fn(),
      };
      return client;
    };
    it('desconecta sin token', async () => {
      const c = mk({});
      await new RegistrosGateway(jwt, validador('guardia')).handleConnection(c);
      expect(c.disconnect).toHaveBeenCalled();
    });
    it('desconecta a un locatario', async () => {
      const c = mk({
        token: jwt.sign({ ...base, rol: 'locatario', condominio_id: 7 }),
      });
      await new RegistrosGateway(jwt, validador('locatario')).handleConnection(
        c,
      );
      expect(c.disconnect).toHaveBeenCalled();
    });
    it('acepta a un guardia y lo une SOLO a la sala de su condominio', async () => {
      const c = mk({
        token: jwt.sign({ ...base, rol: 'guardia', condominio_id: 7 }),
      });
      await new RegistrosGateway(jwt, validador('guardia')).handleConnection(c);
      expect(c.join).toHaveBeenCalledTimes(1);
      expect(c.join).toHaveBeenCalledWith('condominio:7');
      expect(c.disconnect).not.toHaveBeenCalled();
    });
    it('desconecta a un guardia sin condominio', async () => {
      const c = mk({ token: jwt.sign({ ...base, rol: 'guardia' }) });
      await new RegistrosGateway(jwt, validador('guardia')).handleConnection(c);
      expect(c.disconnect).toHaveBeenCalled();
    });
  });
});
