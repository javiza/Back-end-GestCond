import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { firmarRevocacion } from './revocacion';

describe('AuthService.revocarSesion', () => {
  const jwt = new JwtService({ secret: 's'.repeat(48) });
  const db: any = {
    query: jest.fn().mockResolvedValue([{ token_version: 1 }]),
  };
  const usuarios: any = {};
  const service = new AuthService(usuarios, jwt, db);

  beforeEach(() => db.query.mockClear());

  it('incrementa token_version solo para el usuario identificado por un JWT firmado', async () => {
    const token = jwt.sign({ sub: 42 });
    await service.revocarSesion(token);
    expect(db.query).toHaveBeenCalledWith(
      'UPDATE usuarios SET token_version = token_version + 1 WHERE id = $1',
      [42],
    );
  });

  it('no revoca ninguna cuenta si el token no tiene firma válida', async () => {
    await service.revocarSesion('token-manipulado');
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('AuthService.revocarPendiente', () => {
  process.env.JWT_SECRET = 'k'.repeat(48);
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const db: any = { query: jest.fn() };
  const service = new AuthService({} as any, jwt, db);

  beforeEach(() => db.query.mockClear());

  it('revoca solo la versión con la que se emitió', async () => {
    await service.revocarPendiente(firmarRevocacion(jwt, 42, 3));
    expect(db.query.mock.calls[0][1]).toEqual([42, 3]);
  });

  it('no acepta un token de sesión', async () => {
    await service.revocarPendiente(jwt.sign({ sub: 42, tv: 3 }));
    expect(db.query).not.toHaveBeenCalled();
  });

  it('el token de revocación no sirve como token de sesión', () => {
    expect(() => jwt.verify(firmarRevocacion(jwt, 42, 3))).toThrow();
  });
});
