import { TrabajosWhatsappService } from './trabajos-whatsapp.service';

type Q = { sql: string; params: any[] };

function montar(opts: {
  ventana: boolean;
  telefono?: string | null;
  envio?: { ok: boolean; codigo?: number; error?: string; messageId?: string };
  credCondominio?: number | null;
  personal?: { id: number }[];
  actualizaEstado?: any[];
  actualizaObs?: any[];
  pendientes?: { id: number }[];
}) {
  const qs: Q[] = [];
  const ds: any = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      qs.push({ sql, params });
      if (
        sql.includes('FROM trabajos t') &&
        sql.includes('JOIN personal_interno')
      )
        return [
          {
            id: 7,
            condominio_id: 1,
            trabajo_realizado: 'Podar pasto',
            fecha_inicio: new Date('2026-11-28T13:00:00Z'),
            fecha_termino: new Date('2026-11-28T17:00:00Z'),
            token: 'abc123',
            estado: 'ASIGNADO',
            nombre: 'Juan',
            telefono:
              opts.telefono === undefined ? '+56912345678' : opts.telefono,
            ventana: opts.ventana,
          },
        ];
      if (sql.startsWith('UPDATE personal_interno'))
        return opts.personal ?? [{ id: 5 }];
      if (sql.includes('SET estado = $3')) return opts.actualizaEstado ?? [];
      if (sql.includes('observacion_trabajador = $3'))
        return opts.actualizaObs ?? [];
      if (sql.includes("aviso_estado = 'PENDIENTE' AND estado = 'ASIGNADO'"))
        return opts.pendientes ?? [];
      return [];
    }),
  };
  const wa: any = {
    enviarLista: jest.fn(
      async () => opts.envio ?? { ok: true, messageId: 'wamid.1' },
    ),
    enviar: jest.fn(async () => ({ ok: true, messageId: 'wamid.2' })),
  };
  const config: any = {
    credencialesWhatsApp: jest.fn(async () =>
      opts.credCondominio === null
        ? null
        : { condominioId: opts.credCondominio ?? 1 },
    ),
  };
  const svc = new TrabajosWhatsappService(ds, wa, config);
  const avisoEstado = () =>
    qs
      .filter((q) => q.sql.includes('SET aviso_estado = $2'))
      .map((q) => q.params[1]);
  return { svc, ds, wa, qs, avisoEstado };
}

describe('TrabajosWhatsappService', () => {
  it('con ventana abierta envía la lista y marca ENVIADO', async () => {
    const t = montar({ ventana: true });
    await t.svc.avisar(1, 7);
    expect(t.wa.enviarLista).toHaveBeenCalledTimes(1);
    const arg = t.wa.enviarLista.mock.calls[0][0];
    expect(arg.telefono).toBe('+56912345678');
    expect(arg.filas.map((f: any) => f.id)).toEqual([
      'TRAB|abc123|TERMINADO',
      'TRAB|abc123|PENDIENTE',
      'TRAB|abc123|NO_TERMINADO',
      'TRAB|abc123|NO_REALIZADO',
    ]);
    expect(t.avisoEstado()).toEqual(['ENVIADO']);
  });

  it('sin ventana de 24 h NO envía (evita plantilla de pago) y queda PENDIENTE', async () => {
    const t = montar({ ventana: false });
    await t.svc.avisar(1, 7);
    expect(t.wa.enviarLista).not.toHaveBeenCalled();
    expect(t.wa.enviar).not.toHaveBeenCalled();
    expect(t.avisoEstado()).toEqual(['PENDIENTE']);
  });

  it('si Meta responde 131047 el aviso queda PENDIENTE, no FALLIDO', async () => {
    const t = montar({
      ventana: true,
      envio: { ok: false, codigo: 131047, error: 'x' },
    });
    await t.svc.avisar(1, 7);
    expect(t.avisoEstado()).toEqual(['PENDIENTE']);
  });

  it('otro error de Meta deja FALLIDO', async () => {
    const t = montar({
      ventana: true,
      envio: { ok: false, codigo: 190, error: 'token' },
    });
    await t.svc.avisar(1, 7);
    expect(t.avisoEstado()).toEqual(['FALLIDO']);
  });

  it('sin teléfono marca SIN_TELEFONO y no envía', async () => {
    const t = montar({ ventana: true, telefono: null });
    await t.svc.avisar(1, 7);
    expect(t.wa.enviarLista).not.toHaveBeenCalled();
    expect(t.avisoEstado()).toEqual(['SIN_TELEFONO']);
  });

  it('si el condominio no tiene su propio WhatsApp activo no usa el de la plataforma', async () => {
    const t = montar({ ventana: true, credCondominio: null });
    await t.svc.avisar(1, 7);
    expect(t.wa.enviarLista).not.toHaveBeenCalled();
    expect(t.avisoEstado()).toEqual(['FALLIDO']);
  });

  it('un número que no es de personal no se procesa', async () => {
    const t = montar({ ventana: true, personal: [] });
    expect(
      await t.svc.alRecibir(1, {
        from: '56900000000',
        type: 'text',
        text: { body: 'hola' },
      }),
    ).toBe(false);
    expect(t.wa.enviar).not.toHaveBeenCalled();
  });

  it('la respuesta de la lista registra el estado, pide observación y queda consumida', async () => {
    const t = montar({
      ventana: true,
      actualizaEstado: [{ id: 7, trabajo_realizado: 'Podar pasto' }],
    });
    const r = await t.svc.alRecibir(1, {
      from: '56912345678',
      type: 'interactive',
      interactive: { list_reply: { id: 'TRAB|abc123|TERMINADO' } },
    });
    expect(r).toBe(true);
    const upd = t.qs.find((q) => q.sql.includes('SET estado = $3'))!;
    expect(upd.params).toEqual(['abc123', 1, 'TERMINADO', [5]]);
    expect(t.wa.enviar.mock.calls[0][0].texto).toContain('observación');
  });

  it('un estado inventado no modifica nada', async () => {
    const t = montar({ ventana: true });
    await t.svc.alRecibir(1, {
      from: '56912345678',
      type: 'interactive',
      interactive: { list_reply: { id: 'TRAB|abc123|HACKEADO' } },
    });
    expect(t.qs.some((q) => q.sql.includes('SET estado = $3'))).toBe(false);
  });

  it('el texto siguiente se guarda como observación', async () => {
    const t = montar({ ventana: true, actualizaObs: [{ id: 7 }] });
    const r = await t.svc.alRecibir(1, {
      from: '56912345678',
      type: 'text',
      text: { body: 'Faltó cortar la parte trasera' },
    });
    expect(r).toBe(true);
    const upd = t.qs.find((q) =>
      q.sql.includes('observacion_trabajador = $3'),
    )!;
    expect(upd.params[2]).toBe('Faltó cortar la parte trasera');
  });

  it('responder "no" no guarda observación', async () => {
    const t = montar({ ventana: true, actualizaObs: [{ id: 7 }] });
    await t.svc.alRecibir(1, {
      from: '56912345678',
      type: 'text',
      text: { body: 'No' },
    });
    const upd = t.qs.find((q) =>
      q.sql.includes('observacion_trabajador = $3'),
    )!;
    expect(upd.params[2]).toBeNull();
  });

  it('un texto cualquiera abre la ventana y entrega los avisos pendientes', async () => {
    const t = montar({ ventana: true, pendientes: [{ id: 7 }] });
    const r = await t.svc.alRecibir(1, {
      from: '56912345678',
      type: 'text',
      text: { body: 'hola' },
    });
    expect(r).toBe(false); // no era observación: pasa también a la bandeja
    expect(t.wa.enviarLista).toHaveBeenCalledTimes(1);
  });
});
