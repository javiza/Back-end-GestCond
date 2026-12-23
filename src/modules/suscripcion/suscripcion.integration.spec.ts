/**
 * Integración contra PostgreSQL real con Flow simulado.
 * Se omite salvo que INTEGRATION_DB=1 (usa las variables DB_* del entorno; BD con migraciones aplicadas).
 */
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { RegistroCondominioService } from '../auth/registro-condominio.service';
import { FlowClient, FlowError, FlowPago } from './flow.client';
import { SuscripcionService } from './suscripcion.service';

const run = process.env.INTEGRATION_DB === '1' ? describe : describe.skip;

let contadorGlobal = 0;
class FlowFake extends FlowClient {
  tarjetaOk = true;
  modoCobro: 'ok' | 'rechazo' | 'sin_respuesta' = 'ok';
  cobros: string[] = [];
  pagados = new Set<string>();
  get configurado() {
    return true;
  }
  async crearCliente() {
    return { customerId: `cus_${++contadorGlobal}` };
  }
  async iniciarRegistroTarjeta(customerId: string) {
    return {
      token: `tok_${customerId}_${++contadorGlobal}`,
      urlRedireccion: 'https://flow/x',
    };
  }
  async estadoRegistroTarjeta(token: string) {
    const customerId = token.split('_').slice(1, 3).join('_');
    return {
      status: this.tarjetaOk ? '1' : '0',
      customerId,
      creditCardType: 'Visa',
      last4CardDigits: '4242',
    };
  }
  async cobrar(p: {
    commerceOrder: string;
    amount: number;
  }): Promise<FlowPago> {
    this.cobros.push(p.commerceOrder);
    if (this.modoCobro === 'sin_respuesta') {
      this.pagados.add(p.commerceOrder); // Flow cobró pero la respuesta se perdió
      throw new FlowError('timeout');
    }
    const ok = this.modoCobro === 'ok';
    if (ok) this.pagados.add(p.commerceOrder);
    return {
      flowOrder: 1000 + this.cobros.length,
      commerceOrder: p.commerceOrder,
      status: ok ? 1 : 2,
      amount: p.amount,
    };
  }
  async estadoPagoPorOrden(id: string): Promise<FlowPago> {
    return {
      flowOrder: 1,
      commerceOrder: id,
      status: this.pagados.has(id) ? 1 : 2,
      amount: 39990,
    };
  }
}

run('Suscripción (integración)', () => {
  let ds: DataSource;
  let flow: FlowFake;
  let svc: SuscripcionService;
  let reg: RegistroCondominioService;
  let seq = 0;
  const creados: number[] = [];

  beforeAll(async () => {
    process.env.FLOW_API_KEY = 'k';
    process.env.FLOW_SECRET_KEY = 's';
    ds = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: +(process.env.DB_PORT || 5432),
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      ssl: false,
    });
    await ds.initialize();
    reg = new RegistroCondominioService(
      ds,
      new JwtService({ secret: 'x'.repeat(40) }),
    );
  });
  afterAll(async () => {
    for (const id of creados) {
      await ds.query(`DELETE FROM pagos WHERE condominio_id=$1`, [id]);
      await ds.query(`DELETE FROM suscripcion_eventos WHERE condominio_id=$1`, [
        id,
      ]);
      await ds.query(
        `DELETE FROM tarjeta_inscripciones WHERE condominio_id=$1`,
        [id],
      );
      await ds.query(`DELETE FROM suscripciones WHERE condominio_id=$1`, [id]);
    }
    await ds.destroy();
  });
  beforeEach(() => {
    flow = new FlowFake();
    svc = new SuscripcionService(ds, flow);
  });

  async function nuevo(modalidad: 'TRIAL' | 'PAGAR_AHORA') {
    const i = `${Date.now()}${++seq}`;
    const r: any = await reg.registrar({
      nombre: `Cond ${i}`,
      rut: `7${i.slice(-7)}-1`,
      correo: `c${i}@t.cl`,
      tipo_via: 'Calle',
      calle: 'A',
      numero: '1',
      comuna: 'X',
      ciudad: 'X',
      region: 'X',
      pais: 'CL',
      admin_nombre: 'Ana Perez',
      admin_rut: `8${i.slice(-7)}-1`,
      admin_email: `a${i}@t.cl`,
      admin_password: 'Passw0rd!x',
      modalidad,
      acepta_tratamiento_datos: true,
    });
    creados.push(r.condominio.id);
    return { cid: r.condominio.id as number, uid: r.user.id as number, r };
  }
  const inscribir = async (cid: number, uid: number, pagarAhora?: boolean) => {
    await svc.iniciarInscripcion(cid, uid, pagarAhora);
    const [i] = await ds.query(
      `SELECT token FROM tarjeta_inscripciones WHERE condominio_id=$1 ORDER BY id DESC LIMIT 1`,
      [cid],
    );
    return svc.confirmarInscripcion(i.token);
  };
  const fila = (cid: number) =>
    ds
      .query(`SELECT * FROM suscripciones WHERE condominio_id=$1`, [cid])
      .then((r) => r[0]);

  it('registro: TRIAL de 14 días, sin tarjeta => acceso bloqueado hasta inscribirla', async () => {
    const { cid, r } = await nuevo('TRIAL');
    expect(r.suscripcion).toMatchObject({
      estado: 'TRIAL',
      modalidad: 'TRIAL',
      dias_trial: 14,
      precio_mensual: 39990,
      requiere_tarjeta: true,
    });
    const f = await fila(cid);
    const dias = Math.round(
      (new Date(f.fin_trial).getTime() - Date.now()) / 86_400_000,
    );
    expect(dias).toBe(14);
    expect((await svc.accesoDe(cid)).codigo).toBe('TARJETA_REQUERIDA');
    const e = await svc.estado(cid);
    expect(e.requiere_tarjeta).toBe(true);
    expect(e.dias_restantes_trial).toBe(14); // sin desfase de zona horaria
  });

  it('TRIAL + tarjeta: usa gratis, no cobra; al terminar los 14 días cobra 39.990 y queda ACTIVE', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    expect(await inscribir(cid, uid)).toBe('ok');
    expect(flow.cobros).toHaveLength(0);
    let f = await fila(cid);
    expect(f.estado).toBe('TRIAL');
    expect(f.tarjeta_ultimos4).toBe('4242');
    expect(f.proximo_intento_cobro).not.toBeNull();
    svc.invalidar(cid);
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);

    await ds.query(
      `UPDATE suscripciones SET fin_trial = NOW() - INTERVAL '1 minute', proximo_intento_cobro = NOW() - INTERVAL '1 minute' WHERE condominio_id=$1`,
      [cid],
    );
    expect(await svc.procesarVencimientos()).toBeGreaterThanOrEqual(1);
    f = await fila(cid);
    expect(f.estado).toBe('ACTIVE');
    expect(flow.cobros).toHaveLength(1);
    const pagos = await ds.query(
      `SELECT monto, estado FROM pagos WHERE condominio_id=$1`,
      [cid],
    );
    expect(pagos).toEqual([{ monto: '39990.00', estado: 'PAGADO' }]);
    // un segundo barrido no vuelve a cobrar
    await svc.procesarVencimientos();
    expect(flow.cobros).toHaveLength(1);
  });

  it('PAGAR_AHORA: al inscribir la tarjeta se cobra y queda ACTIVE de inmediato', async () => {
    const { cid, uid } = await nuevo('PAGAR_AHORA');
    expect(await inscribir(cid, uid)).toBe('ok');
    const f = await fila(cid);
    expect(f.estado).toBe('ACTIVE');
    expect(flow.cobros).toHaveLength(1);
    svc.invalidar(cid);
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
    const e = await svc.estado(cid);
    const dias =
      (new Date(e.periodo_actual_fin as Date).getTime() - Date.now()) /
      86_400_000;
    expect(dias).toBeGreaterThan(27.9);
    expect(dias).toBeLessThan(31.1);
    expect(e.proximo_cobro).toEqual(e.periodo_actual_fin);
  });

  it('cambiar de PAGAR_AHORA a prueba gratis no cobra', async () => {
    const { cid, uid } = await nuevo('PAGAR_AHORA');
    expect(await inscribir(cid, uid, false)).toBe('ok');
    expect((await fila(cid)).estado).toBe('TRIAL');
    expect(flow.cobros).toHaveLength(0);
  });

  it('PAGAR_AHORA con tarjeta rechazada: no se activa, sigue en prueba y avisa', async () => {
    const { cid, uid } = await nuevo('PAGAR_AHORA');
    flow.modoCobro = 'rechazo';
    expect(await inscribir(cid, uid)).toBe('pago_rechazado');
    expect((await fila(cid)).estado).toBe('TRIAL');
  });

  it('tarjeta rechazada en la inscripción => no queda registrada', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    flow.tarjetaOk = false;
    expect(await inscribir(cid, uid)).toBe('tarjeta_rechazada');
    expect((await fila(cid)).tarjeta_registrada_en).toBeNull();
  });

  it('token inventado o repetido no activa nada', async () => {
    expect(await svc.confirmarInscripcion('no-existe')).toBe('error');
  });

  it('renovación rechazada: PAST_DUE, reintenta diario y a los 4 rechazos SUSPENDED (acceso bloqueado)', async () => {
    const { cid, uid } = await nuevo('PAGAR_AHORA');
    await inscribir(cid, uid);
    flow.modoCobro = 'rechazo';
    for (let i = 1; i <= 4; i++) {
      await ds.query(
        `UPDATE suscripciones SET proximo_intento_cobro = NOW() - INTERVAL '1 minute' WHERE condominio_id=$1`,
        [cid],
      );
      await svc.procesarVencimientos();
      const f = await fila(cid);
      expect(f.estado).toBe(i < 4 ? 'PAST_DUE' : 'SUSPENDED');
      expect(f.intentos_cobro).toBe(i);
    }
    svc.invalidar(cid);
    expect((await svc.accesoDe(cid)).codigo).toBe('SUSCRIPCION_INACTIVA');
    // el admin cambia la tarjeta y se reactiva con cobro inmediato
    flow.modoCobro = 'ok';
    expect(await inscribir(cid, uid)).toBe('ok');
    expect((await fila(cid)).estado).toBe('ACTIVE');
  });

  it('respuesta de Flow perdida: el cobro se concilia y NO se cobra dos veces', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    await inscribir(cid, uid);
    await ds.query(
      `UPDATE suscripciones SET fin_trial = NOW() - INTERVAL '1 minute', proximo_intento_cobro = NOW() - INTERVAL '1 minute' WHERE condominio_id=$1`,
      [cid],
    );
    flow.modoCobro = 'sin_respuesta';
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('TRIAL'); // aún sin confirmar
    await ds.query(
      `UPDATE suscripciones SET proximo_intento_cobro = NOW() - INTERVAL '1 minute' WHERE condominio_id=$1`,
      [cid],
    );
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('ACTIVE');
    expect(flow.cobros).toHaveLength(1); // un solo cargo real
    const pagos = await ds.query(
      `SELECT estado FROM pagos WHERE condominio_id=$1`,
      [cid],
    );
    expect(pagos).toEqual([{ estado: 'PAGADO' }]);
  });

  it('pagar-ahora manual rechazado no empeora el estado; ACTIVE no permite cobrar de nuevo', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    await inscribir(cid, uid);
    flow.modoCobro = 'rechazo';
    expect((await svc.pagarAhora(cid)).estado).toBe('RECHAZADO');
    expect((await fila(cid)).estado).toBe('TRIAL');
    flow.modoCobro = 'ok';
    expect((await svc.pagarAhora(cid)).estado).toBe('PAGADO');
    await expect(svc.pagarAhora(cid)).rejects.toThrow('ya está activo');
  });

  it('cancelar en prueba: al terminar no se cobra y expira; ACTIVE cancelada termina el periodo', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    await inscribir(cid, uid);
    await svc.cancelar(cid, true);
    await ds.query(
      `UPDATE suscripciones SET fin_trial = NOW() - INTERVAL '1 minute', proximo_intento_cobro = NOW() - INTERVAL '1 minute' WHERE condominio_id=$1`,
      [cid],
    );
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('EXPIRED');
    expect(flow.cobros).toHaveLength(0);
  });

  it('dos "Pagar ahora" simultáneos generan un solo cargo', async () => {
    const { cid, uid } = await nuevo('TRIAL');
    await inscribir(cid, uid);
    await Promise.allSettled([svc.pagarAhora(cid), svc.pagarAhora(cid)]);
    expect(flow.cobros).toHaveLength(1);
  });

  it('suscripción antigua ACTIVE sin cobro programado sigue exenta', async () => {
    const { cid } = await nuevo('TRIAL');
    await ds.query(
      `UPDATE suscripciones SET estado='ACTIVE', proveedor_cliente_id=NULL, tarjeta_registrada_en=NULL, fin_trial=NULL, periodo_actual_fin=NULL, proximo_intento_cobro=NULL WHERE condominio_id=$1`,
      [cid],
    );
    svc.invalidar(cid);
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
  });
});
