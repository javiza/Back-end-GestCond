import { UnauthorizedException } from '@nestjs/common';
import { RegistrosGateway } from './registros.gateway';
import { SesionValidator } from '../auth/sesion-validator.service';

describe('RegistrosGateway - salas por condominio', () => {
  const mkClient = () => ({
    id: 'c1',
    handshake: { auth: { token: 't' }, headers: {} },
    data: {} as any,
    join: jest.fn(),
    disconnect: jest.fn(),
  });
  const payload = (extra: any = {}) => ({
    sub: 1,
    email: 'a@b.cl',
    nombre: 'A',
    rol: 'guardia',
    tv: 0,
    condominio_id: 3,
    ...extra,
  });

  /** Validador real; la base y los usuarios son dobles que se pueden cambiar durante la prueba. */
  const montar = (
    p: any,
    estado: { usuario: any; filas: any[] } = {
      usuario: { id: 1, rol: p.rol, token_version: 0 },
      filas: [{}],
    },
  ) => {
    const sesion = new SesionValidator(
      { findActivoById: async () => estado.usuario } as any,
      { query: async () => estado.filas } as any,
    );
    return {
      gw: new RegistrosGateway({ verify: () => p } as any, sesion),
      estado,
    };
  };

  it('une al cliente solo a la sala de su condominio', async () => {
    const { gw } = montar(payload());
    const c = mkClient();
    await gw.handleConnection(c as any);
    expect(c.join).toHaveBeenCalledWith('condominio:3');
  });

  describe('sesión por cookie (web)', () => {
    const conCookie = (origin?: string) => ({
      id: 'c2',
      handshake: {
        auth: { token: null },
        headers: {
          cookie: 'sentri_session=tok',
          ...(origin ? { origin } : {}),
        },
      },
      data: {} as any,
      join: jest.fn(),
      disconnect: jest.fn(),
    });

    it('acepta la cookie desde un origen permitido', async () => {
      const { gw } = montar(payload());
      const c = conCookie('https://control-accesos-ti1b.onrender.com');
      await gw.handleConnection(c as any);
      expect(c.join).toHaveBeenCalledWith('condominio:3');
    });

    it('rechaza la cookie desde otro sitio (CSWSH) o sin Origin', async () => {
      for (const origen of ['https://sitio-malo.com', undefined]) {
        const { gw } = montar(payload());
        const c = conCookie(origen);
        await gw.handleConnection(c as any);
        expect(c.join).not.toHaveBeenCalled();
        expect(c.disconnect).toHaveBeenCalled();
      }
    });
  });

  it('rechaza usuarios sin condominio o con rol no permitido', async () => {
    for (const p of [
      payload({ condominio_id: null }),
      payload({ rol: 'locatario' }),
    ]) {
      const { gw } = montar(p);
      const c = mkClient();
      await gw.handleConnection(c as any);
      expect(c.join).not.toHaveBeenCalled();
      expect(c.disconnect).toHaveBeenCalled();
    }
  });

  it('rechaza el handshake si el token fue revocado (token_version distinto)', async () => {
    const { gw } = montar(payload({ tv: 0 }), {
      usuario: { id: 1, rol: 'guardia', token_version: 5 },
      filas: [{}],
    });
    const c = mkClient();
    await gw.handleConnection(c as any);
    expect(c.join).not.toHaveBeenCalled();
    expect(c.disconnect).toHaveBeenCalled();
  });

  it('rechaza el handshake si el condominio está suspendido o inactivo', async () => {
    const { gw } = montar(payload(), {
      usuario: { id: 1, rol: 'guardia', token_version: 0 },
      filas: [],
    });
    const c = mkClient();
    await gw.handleConnection(c as any);
    expect(c.disconnect).toHaveBeenCalled();
  });

  it('un socket ya conectado se desconecta cuando su sesión se revoca', async () => {
    const p = payload();
    const { gw, estado } = montar(p);
    const c: any = mkClient();
    await gw.handleConnection(c);
    gw.server = { sockets: { sockets: new Map([['c1', c]]) } } as any;

    await gw.revalidarConectados();
    expect(c.disconnect).not.toHaveBeenCalled();

    estado.usuario = { id: 1, rol: 'guardia', token_version: 1 }; // se le cerró la sesión
    await gw.revalidarConectados();
    expect(c.disconnect).toHaveBeenCalledWith(true);
  });

  it('un error de infraestructura al revalidar NO expulsa a nadie', async () => {
    const sesion: any = {
      validar: jest
        .fn()
        .mockResolvedValueOnce({ id: 1, rol: 'guardia', condominio_id: 3 })
        .mockRejectedValue(new Error('db caída')),
    };
    const gw = new RegistrosGateway({ verify: () => payload() } as any, sesion);
    const c: any = mkClient();
    await gw.handleConnection(c);
    gw.server = { sockets: { sockets: new Map([['c1', c]]) } } as any;
    await gw.revalidarConectados();
    expect(c.disconnect).not.toHaveBeenCalled();
  });

  it('una revocación real (401) sí desconecta', async () => {
    const sesion: any = {
      validar: jest
        .fn()
        .mockResolvedValueOnce({ id: 1, rol: 'guardia', condominio_id: 3 })
        .mockRejectedValue(new UnauthorizedException()),
    };
    const gw = new RegistrosGateway({ verify: () => payload() } as any, sesion);
    const c: any = mkClient();
    await gw.handleConnection(c);
    gw.server = { sockets: { sockets: new Map([['c1', c]]) } } as any;
    await gw.revalidarConectados();
    expect(c.disconnect).toHaveBeenCalledWith(true);
  });

  it('emite solo a la sala del condominio del registro', () => {
    const emit = jest.fn();
    const to = jest.fn(() => ({ emit }));
    const gw = new RegistrosGateway({} as any, {} as any);
    gw.server = { to } as any;
    gw.emitirNuevoRegistro({ condominio_id: 3, id: 1 });
    expect(to).toHaveBeenCalledWith('condominio:3');
    expect(emit).toHaveBeenCalledWith('actualizarRegistros', {
      condominio_id: 3,
      id: 1,
    });
  });
});
