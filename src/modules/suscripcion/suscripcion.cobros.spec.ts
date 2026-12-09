import { protegerCsrf } from '../auth/sesion-cookie';
import { SuscripcionService } from './suscripcion.service';

function montar(extra: Record<string, unknown>) {
  const fila: any = {
    id: 1,
    condominio_id: 5,
    estado: 'TRIAL',
    modalidad_registro: 'TRIAL',
    fin_trial: Date.now() + 14 * 86_400_000,
    periodo_actual_inicio: null,
    periodo_actual_fin: null,
    proximo_intento_cobro: null,
    tarjeta_registrada_en: null,
    proveedor_cliente_id: 'cus',
    intentos_cobro: 0,
    cancelar_al_fin_periodo: false,
    precio_mensual: 39990,
    ...extra,
  };
  const sentencias: { sql: string; params: any[] }[] = [];
  const query = async (sql: string, params: any[] = []) => {
    sentencias.push({ sql, params });
    if (sql.includes('FROM suscripciones s JOIN')) return [{ ...fila }];
    if (sql.includes('SET modalidad_registro'))
      fila.modalidad_registro = params[1];
    if (sql.includes('FROM tarjeta_inscripciones'))
      return [{ id: 1, suscripcion_id: 1, estado: 'PENDIENTE' }];
    if (sql.includes('COUNT(*)')) return [{ n: 0 }];
    if (sql.includes('INSERT INTO pagos')) return [{ id: 9 }];
    if (sql.includes("SET estado = 'PAGADO'")) return [{ id: 9 }];
    return [];
  };
  const flow: any = {
    configurado: true,
    iniciarRegistroTarjeta: async () => ({ token: 't', urlRedireccion: 'u' }),
    estadoRegistroTarjeta: async () => ({ status: '1', customerId: 'cus' }),
    cobrar: jest.fn(async () => ({ status: 1, flowOrder: 1 })),
  };
  const ds: any = { query, transaction: async (f: any) => f({ query }) };
  return { svc: new SuscripcionService(ds, flow), flow, fila, sentencias };
}

describe('Cobros: elección de plan y cancelación', () => {
  it('no cobra si se cambia de "pagar ahora" a prueba gratis', async () => {
    const { svc, flow } = montar({ modalidad_registro: 'PAGAR_AHORA' });
    await svc.iniciarInscripcion(5, 1, false);
    await svc.confirmarInscripcion('t');
    expect(flow.cobrar).not.toHaveBeenCalled();
  });

  it('cobra si la última elección es pagar ahora', async () => {
    const { svc, flow } = montar({});
    await svc.iniciarInscripcion(5, 1, true);
    await svc.confirmarInscripcion('t');
    expect(flow.cobrar).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, true],
    [false, false],
  ])('pago manual=%s anula la cancelación: %s', async (manual, anula) => {
    const { svc, sentencias } = montar({
      estado: 'CANCELLED',
      cancelar_al_fin_periodo: true,
    });
    await svc.cobrar(1, { manual });
    const upd = sentencias.find((s) => s.sql.includes("SET estado = 'ACTIVE'"));
    expect(upd?.sql).toContain('cancelar_al_fin_periodo AND NOT $4');
    expect(upd?.params[3]).toBe(anula);
  });
});

describe('Cobros: cancelada con pago atrasado', () => {
  const atrasada = {
    estado: 'PAST_DUE',
    cancelar_al_fin_periodo: true,
    tarjeta_registrada_en: Date.now(),
    intentos_cobro: 1,
  };

  it('no vuelve a cobrar y queda CANCELLED', async () => {
    const { svc, flow, sentencias } = montar(atrasada);
    await (svc as any).procesarUna(1);
    expect(flow.cobrar).not.toHaveBeenCalled();
    const cierre = sentencias.find((s) =>
      s.sql.includes('cancelada_en = NOW()'),
    );
    expect(cierre?.params[1]).toBe('CANCELLED');
  });

  it('si había un cobro sin respuesta que sí se pagó, lo registra y no cierra', async () => {
    const { svc, flow, sentencias } = montar(atrasada);
    const ds = (svc as any).dataSource;
    const original = ds.query;
    ds.query = async (sql: string, params: any[]) =>
      sql.includes("estado = 'PENDIENTE' AND proveedor")
        ? [{ id: 9, referencia_externa: 'o1', creado_hace_min: 60 }]
        : original(sql, params);
    flow.estadoPagoPorOrden = async () => ({ status: 1, flowOrder: 1 });
    await (svc as any).procesarUna(1);
    expect(flow.cobrar).not.toHaveBeenCalled();
    expect(
      sentencias.some((s) => s.sql.includes("SET estado = 'ACTIVE'")),
    ).toBe(true);
    expect(sentencias.some((s) => s.sql.includes('cancelada_en = NOW()'))).toBe(
      false,
    );
  });
});

describe('CSRF y retorno de Flow', () => {
  const probar = (path: string) => {
    const next = jest.fn();
    const res: any = { status: jest.fn(() => ({ json: jest.fn() })) };
    const req: any = {
      method: 'POST',
      path,
      headers: { origin: 'https://www.flow.cl', cookie: 'sentri_session=x' },
    };
    protegerCsrf(['https://app.ejemplo.cl'])(req, res, next);
    return { next, res };
  };

  it('deja pasar el retorno de Flow', () => {
    expect(probar('/suscripcion/flow/retorno').next).toHaveBeenCalled();
  });

  it('sigue bloqueando otras rutas desde un origen ajeno', () => {
    const { next, res } = probar('/suscripcion/pagar-ahora');
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
