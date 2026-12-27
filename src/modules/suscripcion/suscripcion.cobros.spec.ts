import { protegerCsrf } from '../auth/sesion-cookie';
import { SuscripcionService } from './suscripcion.service';

function montar(extra: Record<string, unknown> = {}) {
  const fila: any = {
    id: 1,
    condominio_id: 5,
    estado: 'PAST_DUE',
    proveedor_pago: 'MERCADOPAGO',
    proveedor_cliente_id: 'pre-1',
    cancelar_al_fin_periodo: true,
    precio_mensual: 39990,
    ...extra,
  };
  const sentencias: { sql: string; params: any[] }[] = [];
  const query = async (sql: string, params: any[] = []) => {
    sentencias.push({ sql, params });
    return sql.includes('FROM suscripciones s JOIN') ? [{ ...fila }] : [];
  };
  const mp: any = {
    configurado: true,
    obtener: jest.fn(async () => ({ status: 'cancelled' })),
    facturas: jest.fn(async () => []),
    cancelar: jest.fn(async () => undefined),
  };
  const ds: any = { query, transaction: async (f: any) => f({ query }) };
  const cierre = () =>
    sentencias.find((s) => s.sql.includes('cancelada_en = NOW()'));
  return { svc: new SuscripcionService(ds, mp), mp, cierre, sentencias };
}

describe('Cobros con Mercado Pago: cancelación', () => {
  it('una suscripción atrasada y cancelada queda CANCELLED', async () => {
    const { svc, sentencias } = montar();
    await (svc as any).procesarUna(1);
    expect(sentencias.some((s) => s.params.includes('CANCELLED'))).toBe(true);
  });

  it('la baja de la comunidad detiene el cobro en Mercado Pago', async () => {
    const { svc, mp, cierre } = montar({ estado: 'ACTIVE' });
    await svc.cancelarPorEliminacion(5);
    expect(mp.cancelar).toHaveBeenCalledWith('pre-1');
    expect(cierre()).toBeDefined();
  });

  it('si Mercado Pago falla, la baja no sigue', async () => {
    const { svc, mp, cierre } = montar({ estado: 'ACTIVE' });
    mp.cancelar.mockRejectedValue(new Error('sin conexión'));
    await expect(svc.cancelarPorEliminacion(5)).rejects.toThrow();
    expect(cierre()).toBeUndefined();
  });
});

describe('CSRF en la suscripción', () => {
  it('bloquea un origen ajeno que llega con la cookie de sesión', () => {
    const next = jest.fn();
    const res: any = { status: jest.fn(() => ({ json: jest.fn() })) };
    const req: any = {
      method: 'POST',
      path: '/suscripcion/cancelar',
      headers: {
        origin: 'https://ajeno.ejemplo.cl',
        cookie: 'sentri_session=x',
      },
    };
    protegerCsrf(['https://app.ejemplo.cl'])(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
