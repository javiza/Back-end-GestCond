import {
  COOKIE_SESION,
  entregarSesion,
  esModoBearer,
  expiracionMs,
  leerCookie,
  protegerCsrf,
  revisarConfigCookie,
  tokenDePeticion,
} from './sesion-cookie';

const jwt = (exp: number) =>
  `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;

function resFalso() {
  const r: any = { cookies: [] as any[], status: jest.fn(), json: jest.fn() };
  r.cookie = (n: string, v: string, o: any) => r.cookies.push({ n, v, o });
  r.clearCookie = jest.fn();
  r.status.mockReturnValue(r);
  return r;
}

describe('sesion-cookie', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('lee la cookie de sesión entre varias', () => {
    expect(
      leerCookie(`a=1; ${COOKIE_SESION}=abc.def; b=2`, COOKIE_SESION),
    ).toBe('abc.def');
    expect(leerCookie('a=1', COOKIE_SESION)).toBeNull();
    expect(leerCookie(undefined, COOKIE_SESION)).toBeNull();
  });

  it('tokenDePeticion prefiere la cookie y acepta Bearer', () => {
    expect(
      tokenDePeticion({
        headers: { cookie: `${COOKIE_SESION}=C`, authorization: 'Bearer B' },
      } as any),
    ).toBe('C');
    expect(
      tokenDePeticion({ headers: { authorization: 'Bearer B' } } as any),
    ).toBe('B');
    expect(tokenDePeticion({ headers: {} } as any)).toBe('');
  });

  it('expiracionMs lee exp del JWT', () => {
    expect(expiracionMs(jwt(2_000_000_000))).toBe(2_000_000_000_000);
    expect(expiracionMs('basura')).toBeNull();
  });

  it('web: fija la cookie httpOnly y NO entrega el token en el cuerpo', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.COOKIE_SECURE;
    delete process.env.COOKIE_SAMESITE;
    const res = resFalso();
    const token = jwt(Math.floor(Date.now() / 1000) + 3600);
    const out: any = entregarSesion({ headers: {} } as any, res, {
      access_token: token,
      user: { id: 1 },
    });
    expect(out.access_token).toBeUndefined();
    expect(out.user).toEqual({ id: 1 });
    expect(out.expira_en).toBeGreaterThan(Date.now());
    expect(res.cookies[0]).toMatchObject({ n: COOKIE_SESION, v: token });
    expect(res.cookies[0].o).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
  });

  it('en local (sin https) usa SameSite=Lax y no Secure', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.COOKIE_SECURE;
    delete process.env.COOKIE_SAMESITE;
    const res = resFalso();
    entregarSesion({ headers: {} } as any, res, {
      access_token: jwt(Math.floor(Date.now() / 1000) + 60),
    });
    expect(res.cookies[0].o).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
    });
  });

  it('nativo (x-auth-mode: bearer): token en el cuerpo y sin cookie', () => {
    const res = resFalso();
    const req: any = { headers: { 'x-auth-mode': 'bearer' } };
    expect(esModoBearer(req)).toBe(true);
    const out: any = entregarSesion(req, res, {
      access_token: jwt(2_000_000_000),
    });
    expect(out.access_token).toBeDefined();
    expect(res.cookies).toHaveLength(0);
  });

  describe('protegerCsrf', () => {
    const mw = protegerCsrf(['https://front.app', 'http://localhost:4200']);
    const cookie = `${COOKIE_SESION}=t`;
    const correr = (req: any) => {
      const res = resFalso();
      const next = jest.fn();
      mw(req, res, next);
      return { res, next };
    };

    it('deja pasar lecturas', () => {
      expect(
        correr({ method: 'GET', headers: { cookie } }).next,
      ).toHaveBeenCalled();
    });
    it('deja pasar escrituras sin cookie (login, webhooks)', () => {
      expect(correr({ method: 'POST', headers: {} }).next).toHaveBeenCalled();
    });
    it('deja pasar escrituras con Bearer', () => {
      expect(
        correr({
          method: 'POST',
          headers: { cookie, authorization: 'Bearer x' },
        }).next,
      ).toHaveBeenCalled();
    });
    it('acepta escrituras con cookie desde un origen permitido', () => {
      expect(
        correr({
          method: 'POST',
          headers: { cookie, origin: 'https://front.app' },
        }).next,
      ).toHaveBeenCalled();
    });
    it('acepta Referer permitido si no hay Origin', () => {
      expect(
        correr({
          method: 'DELETE',
          headers: { cookie, referer: 'http://localhost:4200/x' },
        }).next,
      ).toHaveBeenCalled();
    });
    it('rechaza con 403 escrituras con cookie desde otro origen o sin origen', () => {
      for (const headers of [
        { cookie, origin: 'https://malo.com' },
        { cookie },
      ]) {
        const { res, next } = correr({ method: 'POST', headers });
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(403);
      }
    });
  });

  describe('revisarConfigCookie', () => {
    beforeEach(() => {
      delete process.env.COOKIE_SECURE;
      delete process.env.COOKIE_SAMESITE;
      delete process.env.COOKIE_DOMAIN;
    });

    it('producción por defecto: Secure + None y avisa del riesgo de terceros', () => {
      process.env.NODE_ENV = 'production';
      const c = revisarConfigCookie(['https://front.app']);
      expect(c).toMatchObject({ secure: true, sameSite: 'none' });
      expect(c.advertencias.some((a) => a.includes('SameSite=None'))).toBe(
        true,
      );
    });

    it('dominio propio compartido: Lax sin advertencias', () => {
      process.env.NODE_ENV = 'production';
      process.env.COOKIE_SAMESITE = 'lax';
      process.env.COOKIE_DOMAIN = '.midominio.cl';
      const c = revisarConfigCookie(['https://app.midominio.cl']);
      expect(c).toMatchObject({
        secure: true,
        sameSite: 'lax',
        domain: '.midominio.cl',
      });
      expect(c.advertencias).toEqual([]);
    });

    it('avisa de Secure apagado en producción y de orígenes http no locales', () => {
      process.env.NODE_ENV = 'production';
      process.env.COOKIE_SECURE = 'false';
      const c = revisarConfigCookie(['http://front.midominio.cl']);
      expect(c.advertencias.length).toBe(2);
    });

    it('local: sin avisos', () => {
      process.env.NODE_ENV = 'development';
      expect(
        revisarConfigCookie(['http://localhost:4200']).advertencias,
      ).toEqual([]);
    });
  });
});
