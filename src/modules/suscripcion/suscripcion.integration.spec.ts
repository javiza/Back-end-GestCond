/**
 * Integración contra PostgreSQL real con Mercado Pago simulado.
 * Se omite salvo que INTEGRATION_DB=1 (usa las variables DB_*; BD con migraciones aplicadas).
 */
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { RegistroCondominioService } from '../auth/registro-condominio.service';
import { MercadoPagoClient, MpError, MpFactura } from './mercadopago.client';
import { SuscripcionService } from './suscripcion.service';

const run = process.env.INTEGRATION_DB === '1' ? describe : describe.skip;
let n = 0;

class MpFake extends MercadoPagoClient {
  estados = new Map<string, string>();
  cobros = new Map<string, MpFactura[]>();
  caido = false;
  get configurado() {
    return true;
  }
  async crearSuscripcion() {
    const id = `pre_${Date.now()}_${++n}`;
    this.estados.set(id, 'pending');
    return { id, status: 'pending', init_point: 'https://mp/x' };
  }
  async obtener(id: string) {
    if (this.caido) throw new MpError('caído');
    return { id, status: this.estados.get(id)! };
  }
  async cancelar(id: string) {
    if (this.caido) throw new MpError('caído');
    this.estados.set(id, 'cancelled');
  }
  async facturas(id: string) {
    return this.cobros.get(id) ?? [];
  }
  cobrar(id: string, status = 'approved') {
    const l = this.cobros.get(id) ?? [];
    const k = `${Date.now()}${++n}`;
    l.push({
      id: k,
      preapproval_id: id,
      transaction_amount: 39990,
      payment: { id: k, status },
    });
    this.cobros.set(id, l);
  }
}

run('Suscripción con Mercado Pago (integración)', () => {
  let ds: DataSource;
  let mp: MpFake;
  let svc: SuscripcionService;
  let reg: RegistroCondominioService;
  let correos: string[];

  beforeAll(async () => {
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
  afterAll(() => ds.destroy());
  beforeEach(() => {
    mp = new MpFake();
    correos = [];
    const mail: any = {
      enviarPlataforma: async (c: any) => {
        correos.push(c.asunto);
        return { ok: true };
      },
    };
    svc = new SuscripcionService(ds, mp, mail);
  });

  async function nuevo() {
    const i = `${Date.now()}${++n}`;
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
      modalidad: 'TRIAL',
      acepta_tratamiento_datos: true,
    });
    return { cid: r.condominio.id as number, uid: r.user.id as number };
  }
  const fila = async (cid: number) =>
    (
      await ds.query(`SELECT * FROM suscripciones WHERE condominio_id=$1`, [
        cid,
      ])
    )[0];
  const vencer = (cid: number, col: string, dias: number) =>
    ds.query(
      `UPDATE suscripciones SET ${col} = NOW() - make_interval(days => $2::int, mins => 1) WHERE condominio_id=$1`,
      [cid, dias],
    );
  const autorizar = async (cid: number, uid: number) => {
    await svc.iniciarPago(cid, uid);
    const id = (await fila(cid)).proveedor_cliente_id as string;
    mp.estados.set(id, 'authorized');
    return id;
  };

  it('prueba sin pago: se usa y luego se corta sin gracia; pagando vuelve', async () => {
    const { cid, uid } = await nuevo();
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
    await vencer(cid, 'fin_trial', 0);
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('EXPIRED');
    expect((await svc.accesoDe(cid)).bloqueado).toBe(true);
    const id = await autorizar(cid, uid);
    mp.cobrar(id);
    await svc.verificar(cid);
    expect((await fila(cid)).estado).toBe('ACTIVE');
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
  });

  it('un cobro aprobado se registra una sola vez', async () => {
    const { cid, uid } = await nuevo();
    const id = await autorizar(cid, uid);
    mp.cobrar(id);
    await Promise.all([
      svc.verificar(cid),
      svc.notificacion('subscription_preapproval', id),
    ]);
    await svc.verificar(cid);
    expect(await svc.pagos(cid)).toHaveLength(1);
  });

  it('sin cobro mensual: 5 días de gracia, correo, suspensión y cobro detenido', async () => {
    const { cid, uid } = await nuevo();
    const id = await autorizar(cid, uid);
    mp.cobrar(id);
    await svc.verificar(cid);
    await vencer(cid, 'periodo_actual_fin', 1);
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('PAST_DUE');
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
    expect((await svc.estado(cid)).aviso_termino?.tipo).toBe('GRACIA');
    expect(correos.length).toBeGreaterThan(0);
    const antes = correos.length;
    await svc.procesarVencimientos();
    expect(correos).toHaveLength(antes); // no repite el mismo aviso

    await vencer(cid, 'periodo_actual_fin', 5);
    mp.caido = true; // sin poder verificar no se cambia el estado
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('PAST_DUE');
    mp.caido = false;
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('SUSPENDED');
    expect(mp.estados.get(id)).toBe('cancelled');
  });

  it('cancelar detiene Mercado Pago y corta al fin del periodo', async () => {
    const { cid, uid } = await nuevo();
    const id = await autorizar(cid, uid);
    mp.cobrar(id);
    await svc.verificar(cid);
    await svc.cancelar(cid, true);
    expect(mp.estados.get(id)).toBe('cancelled');
    expect((await svc.accesoDe(cid)).bloqueado).toBe(false);
    await vencer(cid, 'periodo_actual_fin', 0);
    await svc.procesarVencimientos();
    expect((await fila(cid)).estado).toBe('CANCELLED');
  });
});
