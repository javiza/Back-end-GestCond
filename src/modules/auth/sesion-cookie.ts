import type { Request, Response, NextFunction, CookieOptions } from 'express';

/**
 * Sesión en cookie `httpOnly`: el JavaScript de la página nunca ve el token, así que una falla XSS
 * no puede robarlo. El navegador la envía solo (el front usa `withCredentials`).
 *
 * Los clientes nativos (Capacitor) no pueden contar con cookies entre sitios; piden el token en el
 * cuerpo con la cabecera `x-auth-mode: bearer` y lo envían como `Authorization: Bearer`.
 *
 * Variables de entorno (todas opcionales):
 *  - COOKIE_SECURE=true|false   por defecto: true solo si NODE_ENV=production (en http local no viaja una cookie Secure).
 *  - COOKIE_SAMESITE=lax|strict|none   por defecto: 'none' si es Secure (front y API en sitios distintos) y 'lax' si no.
 *  - COOKIE_DOMAIN=.midominio.cl   solo si quieres compartirla entre subdominios.
 */
export const COOKIE_SESION = 'sentri_session';

/**
 * Orígenes por defecto: desarrollo web, el front publicado y la app nativa. Capacitor sirve la app
 * desde `https://localhost` (Android) y `capacitor://localhost` (iOS); sin ellos el WebView
 * bloquea por CORS toda petición de la app móvil.
 */
export const ORIGENES_POR_DEFECTO = [
  'http://localhost:4200',
  'http://localhost:8100',
  'https://localhost',
  'capacitor://localhost',
  'https://front-end-gestcond.onrender.com',
  'https://control-accesos-ti1b.onrender.com',
];

/** Orígenes permitidos para CORS, WebSocket y la defensa CSRF (`CORS_ORIGINS` o los de por defecto). */
export function origenesPermitidos(): string[] {
  if (!process.env.CORS_ORIGINS) return ORIGENES_POR_DEFECTO;
  return process.env.CORS_ORIGINS.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
}
export const CABECERA_MODO = 'x-auth-mode';

type SameSite = 'lax' | 'strict' | 'none';

export function leerCookie(
  cabecera: string | undefined,
  nombre: string,
): string | null {
  if (!cabecera) return null;
  for (const par of cabecera.split(';')) {
    const i = par.indexOf('=');
    if (i < 0) continue;
    if (par.slice(0, i).trim() !== nombre) continue;
    const valor = par.slice(i + 1).trim();
    try {
      return decodeURIComponent(valor) || null;
    } catch {
      return null;
    }
  }
  return null;
}

export const tokenDeCookie = (req: Pick<Request, 'headers'>): string | null =>
  leerCookie(req.headers?.cookie, COOKIE_SESION);

/** Token de la petición: cookie primero, `Authorization: Bearer` como alternativa. */
export function tokenDePeticion(req: Pick<Request, 'headers'>): string {
  const cookie = tokenDeCookie(req);
  if (cookie) return cookie;
  return (req.headers?.authorization ?? '').replace(/^bearer\s+/i, '');
}

export const esModoBearer = (req: Pick<Request, 'headers'>): boolean =>
  String(req.headers?.[CABECERA_MODO] ?? '').toLowerCase() === 'bearer';

/** Vencimiento del JWT en milisegundos epoch (null si no se puede leer). */
export function expiracionMs(token: string): number | null {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function opcionesBase(): CookieOptions {
  const secure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : process.env.NODE_ENV === 'production';
  const pedida = (process.env.COOKIE_SAMESITE ?? '').toLowerCase();
  let sameSite: SameSite = (['lax', 'strict', 'none'] as const).includes(
    pedida as SameSite,
  )
    ? (pedida as SameSite)
    : secure
      ? 'none'
      : 'lax';
  // Los navegadores descartan SameSite=None sin Secure
  if (sameSite === 'none' && !secure) sameSite = 'lax';
  return {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
    ...(process.env.COOKIE_DOMAIN ? { domain: process.env.COOKIE_DOMAIN } : {}),
  };
}

/** Configuración efectiva de la cookie y avisos de configuración riesgosa o que puede no funcionar. */
export function revisarConfigCookie(origenes: string[] = []): {
  secure: boolean;
  sameSite: string;
  domain?: string;
  advertencias: string[];
} {
  const { secure, sameSite, domain } = opcionesBase();
  const advertencias: string[] = [];
  const produccion = process.env.NODE_ENV === 'production';
  const pedida = (process.env.COOKIE_SAMESITE ?? '').toLowerCase();
  if (produccion && !secure) {
    advertencias.push(
      'COOKIE_SECURE=false en producción: la cookie de sesión viajaría sin HTTPS.',
    );
  }
  if (pedida === 'none' && !secure) {
    advertencias.push(
      'COOKIE_SAMESITE=none requiere COOKIE_SECURE=true; se usará lax.',
    );
  }
  if (sameSite === 'none') {
    advertencias.push(
      'SameSite=None: el front y la API están en sitios distintos y Safari/Brave pueden bloquear la cookie. ' +
        'Usa un dominio propio compartido (app.x.cl / api.x.cl) con COOKIE_SAMESITE=lax y COOKIE_DOMAIN=.x.cl.',
    );
  }
  if (
    produccion &&
    origenes.some(
      (o) => o.startsWith('http://') && !/localhost|127\.0\.0\.1/.test(o),
    )
  ) {
    advertencias.push(
      'CORS_ORIGINS incluye un origen http:// que no es local: con Secure la cookie no se enviará desde él.',
    );
  }
  return {
    secure: !!secure,
    sameSite: String(sameSite),
    domain: domain,
    advertencias,
  };
}

export function fijarCookieSesion(res: Response, token: string): void {
  const exp = expiracionMs(token);
  res.cookie(COOKIE_SESION, token, {
    ...opcionesBase(),
    ...(exp ? { maxAge: Math.max(0, exp - Date.now()) } : {}),
  });
}

export function borrarCookieSesion(res: Response): void {
  res.clearCookie(COOKIE_SESION, opcionesBase());
}

/**
 * Entrega la sesión según el cliente: cookie `httpOnly` (web) o token en el cuerpo (nativo).
 * En ambos casos agrega `expira_en` para que el front sepa cuándo vence sin leer el token.
 */
export function entregarSesion<T extends { access_token: string }>(
  req: Pick<Request, 'headers'>,
  res: Response,
  resultado: T,
): Omit<T, 'access_token'> & {
  access_token?: string;
  expira_en: number | null;
} {
  const expira_en = expiracionMs(resultado.access_token);
  if (esModoBearer(req)) return { ...resultado, expira_en };
  fijarCookieSesion(res, resultado.access_token);
  const { access_token: _omitido, ...resto } = resultado;
  void _omitido;
  return { ...resto, expira_en };
}

/**
 * Defensa CSRF para la sesión por cookie. Una petición que cambia datos (POST/PUT/PATCH/DELETE) y
 * llega con la cookie de sesión, sin `Authorization`, debe venir de un origen permitido.
 * Las que no traen cookie (login, webhooks, clientes con Bearer) no se tocan.
 * El retorno de Flow queda fuera: llega por POST desde el sitio de Flow, no usa la sesión y el
 * token se verifica contra la API de Flow.
 */
const RUTAS_DE_TERCEROS = new Set(['/suscripcion/flow/retorno']);

export function protegerCsrf(origenesPermitidos: string[]) {
  const permitidos = new Set(
    origenesPermitidos.map((o) => o.replace(/\/$/, '')),
  );
  const seguros = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req: Request, res: Response, next: NextFunction) => {
    if (seguros.has(req.method) || req.headers.authorization) return next();
    if (!tokenDeCookie(req)) return next();
    if (req.method === 'POST' && RUTAS_DE_TERCEROS.has(req.path)) return next();
    let origen = req.headers.origin;
    if (!origen && req.headers.referer) {
      try {
        origen = new URL(req.headers.referer).origin;
      } catch {
        origen = undefined;
      }
    }
    if (origen && permitidos.has(origen.replace(/\/$/, ''))) return next();
    res.status(403).json({
      statusCode: 403,
      message: 'Origen no permitido.',
      error: 'Forbidden',
    });
  };
}
