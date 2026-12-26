import {
  avisoTermino,
  calcularPeriodo,
  evaluarAcceso,
  FilaSuscripcion,
  sumarMes,
} from './suscripcion.logic';

const base = (o: Partial<FilaSuscripcion> = {}): FilaSuscripcion => ({
  id: 1,
  condominio_id: 1,
  estado: 'TRIAL',
  modalidad_registro: 'TRIAL',
  fin_trial: new Date('2026-12-10T12:00:00Z'),
  periodo_actual_inicio: null,
  periodo_actual_fin: null,
  proximo_intento_cobro: null,
  proveedor_cliente_id: 'cus_1',
  tarjeta_marca: 'Visa',
  tarjeta_ultimos4: '4242',
  tarjeta_registrada_en: new Date('2026-11-26T12:00:00Z'),
  intentos_cobro: 0,
  cancelar_al_fin_periodo: false,
  precio_mensual: 39990,
  plan_codigo: 'ESENCIAL',
  plan_nombre: 'Esencial',
  ...o,
});
const ahora = new Date('2026-11-27T12:00:00Z');

describe('evaluarAcceso', () => {
  it('sin suscripción no bloquea (instalaciones previas)', () => {
    expect(evaluarAcceso(null, ahora).bloqueado).toBe(false);
  });

  it('suscripción ACTIVE antigua (sin tarjeta ni periodo) queda exenta', () => {
    const f = base({
      estado: 'ACTIVE',
      proveedor_cliente_id: null,
      tarjeta_registrada_en: null,
      fin_trial: null,
    });
    expect(evaluarAcceso(f, ahora).bloqueado).toBe(false);
  });

  it('TRIAL sin pago se usa hasta el fin y se corta sin gracia', () => {
    const sin = { proveedor_cliente_id: null, tarjeta_registrada_en: null };
    expect(evaluarAcceso(base(sin), ahora).bloqueado).toBe(false);
    const fin = new Date(ahora.getTime() - 1000);
    expect(evaluarAcceso(base({ ...sin, fin_trial: fin }), ahora).codigo).toBe(
      'TRIAL_VENCIDO',
    );
  });

  it('PAST_DUE se corta al pasar 5 días', () => {
    const f = (d: string) =>
      base({ estado: 'PAST_DUE', periodo_actual_fin: new Date(d) });
    expect(evaluarAcceso(f('2026-11-23T12:00:00Z'), ahora).bloqueado).toBe(
      false,
    );
    expect(evaluarAcceso(f('2026-11-21T12:00:00Z'), ahora).bloqueado).toBe(
      true,
    );
  });

  it('TRIAL con tarjeta y días restantes deja usar', () => {
    expect(evaluarAcceso(base(), ahora).bloqueado).toBe(false);
  });

  it('TRIAL vencido: tolera 2 h por el cron y luego bloquea', () => {
    const fin = new Date('2026-11-27T11:00:00Z');
    expect(evaluarAcceso(base({ fin_trial: fin }), ahora).bloqueado).toBe(
      false,
    );
    const a = evaluarAcceso(
      base({ fin_trial: new Date('2026-11-27T08:00:00Z') }),
      ahora,
    );
    expect(a.bloqueado).toBe(true);
    expect(a.codigo).toBe('TRIAL_VENCIDO');
  });

  it('ACTIVE y PAST_DUE (gracia) permiten; SUSPENDED/EXPIRED/CANCELLED bloquean', () => {
    const con = (estado: FilaSuscripcion['estado']) =>
      evaluarAcceso(
        base({ estado, periodo_actual_fin: new Date('2026-12-20') }),
        ahora,
      );
    expect(con('ACTIVE').bloqueado).toBe(false);
    expect(con('PAST_DUE').bloqueado).toBe(false);
    for (const e of ['SUSPENDED', 'EXPIRED', 'CANCELLED'] as const) {
      expect(con(e)).toMatchObject({
        bloqueado: true,
        codigo: 'SUSCRIPCION_INACTIVA',
      });
    }
  });
});

describe('sumarMes / calcularPeriodo', () => {
  it('no desborda en fin de mes', () => {
    expect(sumarMes(new Date(2027, 0, 31)).getMonth()).toBe(1); // febrero
    expect(sumarMes(new Date(2027, 0, 31)).getDate()).toBe(28);
    expect(sumarMes(new Date(2028, 0, 31)).getDate()).toBe(29);
  });

  it('pago inicial parte hoy', () => {
    const { desde, hasta } = calcularPeriodo(
      { estado: 'TRIAL', periodo_actual_fin: null },
      ahora,
    );
    expect(desde).toEqual(ahora);
    expect(hasta.getTime()).toBeGreaterThan(ahora.getTime());
  });

  it('renovación encadena desde el fin del periodo anterior (sin deriva)', () => {
    const fin = new Date('2026-11-26T12:00:00Z');
    const { desde } = calcularPeriodo(
      { estado: 'ACTIVE', periodo_actual_fin: fin },
      ahora,
    );
    expect(desde).toEqual(fin);
  });

  it('tras un atraso largo parte desde hoy', () => {
    const { desde } = calcularPeriodo(
      { estado: 'PAST_DUE', periodo_actual_fin: new Date('2026-09-01') },
      ahora,
    );
    expect(desde).toEqual(ahora);
  });
});

describe('avisoTermino', () => {
  // 28 nov 2026, 11:00 en Chile (UTC-3)
  const hoy = new Date('2026-11-28T14:00:00Z');
  const prueba = (fin: string, o: Partial<FilaSuscripcion> = {}) =>
    avisoTermino(base({ fin_trial: new Date(fin), ...o }), true, hoy);

  it('avisa 2 días antes y 1 día antes', () => {
    expect(prueba('2026-11-30T15:00:00Z')).toMatchObject({
      dias_restantes: 2,
      tipo: 'PRUEBA',
      renovacion: 'AUTOMATICA',
      clave: '1.2026-11-30.2',
    });
    expect(prueba('2026-11-29T15:00:00Z')).toMatchObject({
      dias_restantes: 1,
      clave: '1.2026-11-29.1',
    });
  });

  it('avisa a 5 y 3 días, no a 4 ni vencido', () => {
    expect(prueba('2026-12-03T15:00:00Z')?.dias_restantes).toBe(5);
    expect(prueba('2026-12-01T15:00:00Z')?.dias_restantes).toBe(3);
    expect(prueba('2026-12-02T15:00:00Z')).toBeNull();
    expect(prueba('2026-11-27T15:00:00Z')).toBeNull();
  });

  it('en la gracia cuenta los días hasta el corte', () => {
    const f = base({
      estado: 'PAST_DUE',
      periodo_actual_fin: new Date('2026-11-27T15:00:00Z'),
    });
    expect(avisoTermino(f, true, hoy)).toMatchObject({
      tipo: 'GRACIA',
      dias_restantes: 4,
    });
  });

  it('cuenta días de calendario en Chile, no en UTC ni bloques de 24 h', () => {
    // 30 nov 23:30 en Chile = 1 dic en UTC; faltan más de 48 h pero es "en 2 días"
    expect(prueba('2026-12-01T02:30:00Z')?.dias_restantes).toBe(2);
    // 29 nov 00:30 en Chile: faltan menos de 24 h pero es "mañana"
    expect(prueba('2026-11-29T03:30:00Z')?.dias_restantes).toBe(1);
  });

  it('no se descuadra con el cambio de horario', () => {
    const f = base({ fin_trial: new Date('2027-04-05T15:00:00Z') });
    const a = avisoTermino(f, true, new Date('2027-04-03T15:00:00Z'));
    expect(a?.dias_restantes).toBe(2);
  });

  it('plan pagado: usa el fin del periodo', () => {
    const f = base({
      estado: 'ACTIVE',
      periodo_actual_fin: new Date('2026-11-30T15:00:00Z'),
    });
    expect(avisoTermino(f, true, hoy)).toMatchObject({
      dias_restantes: 2,
      tipo: 'PLAN',
    });
  });

  it('indica si se renueva, si está cancelado o si falta pagar', () => {
    const fin = '2026-11-30T15:00:00Z';
    expect(prueba(fin, { cancelar_al_fin_periodo: true })?.renovacion).toBe(
      'NO_RENUEVA',
    );
    expect(prueba(fin, { tarjeta_registrada_en: null })?.renovacion).toBe(
      'PENDIENTE',
    );
    // sin pasarela configurada no se promete ningún cobro
    expect(
      avisoTermino(base({ fin_trial: new Date(fin) }), false, hoy)?.renovacion,
    ).toBe('PENDIENTE');
  });

  it('sin fecha de término o fuera de vigencia no avisa', () => {
    const fin = new Date('2026-11-30T15:00:00Z');
    expect(
      avisoTermino(base({ estado: 'ACTIVE', fin_trial: null }), true, hoy),
    ).toBeNull();
    for (const estado of ['SUSPENDED', 'CANCELLED', 'EXPIRED'] as const) {
      expect(
        avisoTermino(base({ estado, periodo_actual_fin: fin }), true, hoy),
      ).toBeNull();
    }
  });
});
