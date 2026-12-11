import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

describe('AuthService.revocarSesion', () => {
  const jwt = new JwtService({ secret: 's'.repeat(48) });
  const db: any = { query: jest.fn().mockResolvedValue([{ token_version: 1 }]) };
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
