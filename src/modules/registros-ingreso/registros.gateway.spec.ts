import { RegistrosGateway } from './registros.gateway';

describe('RegistrosGateway - salas por condominio', () => {
  const mkClient = () => ({ id: 'c1', handshake: { auth: { token: 't' }, headers: {} }, data: {} as any, join: jest.fn(), disconnect: jest.fn() });

  it('une al cliente solo a la sala de su condominio', () => {
    const jwt: any = { verify: () => ({ sub: 1, rol: 'guardia', condominio_id: 3 }) };
    const gw = new RegistrosGateway(jwt);
    const c = mkClient();
    gw.handleConnection(c as any);
    expect(c.join).toHaveBeenCalledWith('condominio:3');
  });

  it('rechaza usuarios sin condominio o con rol no permitido', () => {
    for (const payload of [{ sub: 1, rol: 'guardia', condominio_id: null }, { sub: 1, rol: 'locatario', condominio_id: 3 }]) {
      const gw = new RegistrosGateway({ verify: () => payload } as any);
      const c = mkClient();
      gw.handleConnection(c as any);
      expect(c.join).not.toHaveBeenCalled();
      expect(c.disconnect).toHaveBeenCalled();
    }
  });

  it('emite solo a la sala del condominio del registro', () => {
    const emit = jest.fn(); const to = jest.fn(() => ({ emit }));
    const gw = new RegistrosGateway({} as any); gw.server = { to } as any;
    gw.emitirNuevoRegistro({ condominio_id: 3, id: 1 });
    expect(to).toHaveBeenCalledWith('condominio:3');
    expect(emit).toHaveBeenCalledWith('actualizarRegistros', { condominio_id: 3, id: 1 });
  });
});
