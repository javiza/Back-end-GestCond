/**
 * Borrado de datos y recuperación de contraseña contra PostgreSQL real.
 * Se omite salvo INTEGRATION_DB=1. USAR SOLO UNA BASE DESECHABLE: la retención borra en toda la base.
 */
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { RegistroCondominioService } from '../auth/registro-condominio.service';
import { FlowClient } from '../suscripcion/flow.client';
import { PurgaDatosService } from '../suscripcion/purga-datos.service';
import { SuscripcionService } from '../suscripcion/suscripcion.service';
import { EliminacionService } from './eliminacion.service';
import { RecuperacionService } from './recuperacion.service';
import { RetencionCron } from './retencion.cron';

const run = process.env.INTEGRATION_DB === '1' ? describe : describe.skip;
const CLAVE = 'Passw0rd!x';

class FlowFake extends FlowClient {
  get configurado() {
    return true;
  }
  async eliminarCliente() {
    return undefined as any;
  }
}

run('Borrado de datos y recuperación (integración)', () => {
  let ds: DataSource;
  let reg: RegistroCondominioService;
  let suscripcion: SuscripcionService;
  let seq = 0;

  beforeAll(async () => {
    process.env.JWT_SECRET ??= 'x'.repeat(40);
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
    suscripcion = new SuscripcionService(ds, new FlowFake());
  });
  afterAll(async () => {
    await ds.destroy();
  });

  /** Condominio nuevo con su administrador, un guardia y un ingreso. */
  async function nuevo() {
    const i = `${Date.now()}${++seq}`;
    const email = `d${i}@t.cl`;
    const r: any = await reg.registrar({
      nombre: `Datos ${i}`,
      rut: `6${i.slice(-7)}-1`,
      correo: `cd${i}@t.cl`,
      tipo_via: 'Calle',
      calle: 'A',
      numero: '1',
      comuna: 'X',
      ciudad: 'X',
      region: 'X',
      pais: 'CL',
      admin_nombre: 'Ana Perez',
      admin_rut: `5${i.slice(-7)}-1`,
      admin_email: email,
      admin_password: CLAVE,
      modalidad: 'TRIAL',
      acepta_tratamiento_datos: true,
    });
    const cid = r.condominio.id as number;
    const uid = r.user.id as number;
    const [g] = await ds.query(
      `INSERT INTO guardias (nombre, rut, condominio_id) VALUES ('G', $1, $2) RETURNING id`,
      [`4${i.slice(-7)}-1`, cid],
    );
    const ingreso = async (hace: string) => {
      const [f] = await ds.query(
        `INSERT INTO registros_ingreso
           (condominio_id, nombre, autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, id_guardia)
         VALUES ($1, 'Visita', 'Ana', 'Casa 1', 'visita', now() - $2::interval, $3) RETURNING id`,
        [cid, hace, g.id],
      );
      return f.id as number;
    };
    return { cid, uid, email, ingreso };
  }

  const contar = async (tabla: string, cid: number) =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM ${tabla} WHERE condominio_id = $1`,
        [cid],
      )
    )[0].n;
  const usuario = async (id: number) =>
    (await ds.query(`SELECT * FROM usuarios WHERE id = $1`, [id]))[0];

  describe('retención', () => {
    afterEach(() => delete process.env.RETENCION_REGISTROS_INGRESO_MESES);

    it('borra los ingresos de más de 12 meses y conserva los recientes', async () => {
      const c = await nuevo();
      await c.ingreso('13 months');
      const reciente = await c.ingreso('11 months');
      await new RetencionCron(ds).purgar();
      const filas = await ds.query(
        `SELECT id FROM registros_ingreso WHERE condominio_id = $1`,
        [c.cid],
      );
      expect(filas).toEqual([{ id: reciente }]);
    });

    it('con 0 meses no borra ingresos', async () => {
      process.env.RETENCION_REGISTROS_INGRESO_MESES = '0';
      const c = await nuevo();
      await c.ingreso('30 months');
      await new RetencionCron(ds).purgar();
      expect(await contar('registros_ingreso', c.cid)).toBe(1);
    });

    it('anonimiza solo cuentas desactivadas hace más de 24 meses', async () => {
      const vieja = await nuevo();
      const activa = await nuevo();
      await ds.query(`UPDATE usuarios SET activo = FALSE WHERE id = $1`, [
        vieja.uid,
      ]);
      await ds.query(
        `UPDATE usuarios SET desactivado_en = now() - interval '25 months' WHERE id = $1`,
        [vieja.uid],
      );
      await new RetencionCron(ds).purgar();
      expect((await usuario(vieja.uid)).nombre).toBe('Usuario eliminado');
      expect((await usuario(activa.uid)).email).toBe(activa.email);
    });
  });

  describe('eliminación de la cuenta', () => {
    const sesion = (c: { uid: number; cid: number }) =>
      ({ id: c.uid, condominio_id: c.cid, rol: 'administrador' }) as any;
    const servicio = () =>
      new EliminacionService(ds, suscripcion, new FlowFake());

    it('rechaza una contraseña incorrecta sin tocar nada', async () => {
      const c = await nuevo();
      await expect(
        servicio().solicitar(sesion(c), { password: 'otra' } as any),
      ).rejects.toThrow('contraseña');
      const [f] = await ds.query(
        `SELECT eliminacion_programada_en FROM condominios WHERE id = $1`,
        [c.cid],
      );
      expect(f.eliminacion_programada_en).toBeNull();
    });

    it('respeta el plazo de gracia y luego borra solo ese condominio', async () => {
      const c = await nuevo();
      const otro = await nuevo();
      await c.ingreso('1 day');
      await otro.ingreso('1 day');
      const svc = servicio();
      await svc.solicitar(sesion(c), { password: CLAVE } as any);

      await svc.ejecutarVencidas(); // dentro del plazo
      expect(await contar('registros_ingreso', c.cid)).toBe(1);

      await ds.query(
        `UPDATE condominios SET eliminacion_programada_en = now() - interval '1 minute' WHERE id = $1`,
        [c.cid],
      );
      await svc.ejecutarVencidas();
      expect(await contar('registros_ingreso', c.cid)).toBe(0);
      expect(await contar('guardias', c.cid)).toBe(0);
      expect((await usuario(c.uid)).nombre).toBe('Usuario eliminado');
      expect(await contar('suscripciones', c.cid)).toBe(1); // evidencia de cobro
      expect(await contar('registros_ingreso', otro.cid)).toBe(1);
      expect((await usuario(otro.uid)).email).toBe(otro.email);
    });
  });

  describe('purga por falta de pago', () => {
    const cortar = (cid: number, dias: number) =>
      ds.query(
        `UPDATE suscripciones SET estado = 'SUSPENDED', acceso_cortado_en = now() - make_interval(days => $2)
          WHERE condominio_id = $1`,
        [cid, dias],
      );

    it('no borra antes de cumplir el plazo', async () => {
      const c = await nuevo();
      await cortar(c.cid, 13);
      expect(
        await new PurgaDatosService(ds, suscripcion).purgarCondominio(c.cid),
      ).toBe(false);
      expect(await contar('guardias', c.cid)).toBe(1);
    });

    it('cumplido el plazo borra todo ese condominio y ningún otro', async () => {
      const c = await nuevo();
      const otro = await nuevo();
      await c.ingreso('1 day');
      await otro.ingreso('1 day');
      await cortar(c.cid, 15);
      expect(
        await new PurgaDatosService(ds, suscripcion).purgarCondominio(c.cid),
      ).toBe(true);
      expect(
        await ds.query(`SELECT 1 FROM condominios WHERE id = $1`, [c.cid]),
      ).toHaveLength(0);
      expect(await usuario(c.uid)).toBeUndefined();
      expect(await contar('registros_ingreso', otro.cid)).toBe(1);
      expect(await usuario(otro.uid)).toBeDefined();
    });

    it('el interruptor de emergencia la desactiva', async () => {
      process.env.SUSCRIPCION_PURGA_ACTIVA = 'false';
      try {
        expect(
          await new PurgaDatosService(ds, suscripcion).purgarVencidos(),
        ).toBe(0);
      } finally {
        delete process.env.SUSCRIPCION_PURGA_ACTIVA;
      }
    });
  });

  describe('recuperación de contraseña', () => {
    async function preparar() {
      const c = await nuevo();
      const correos: string[] = [];
      const usuarios = {
        findByEmail: async (email: string) =>
          (
            await ds.query(`SELECT * FROM usuarios WHERE email = $1`, [email])
          )[0] ?? null,
      };
      const mail = {
        enviarAUsuario: async (_: number, m: { texto: string }) => {
          correos.push(m.texto);
          return { ok: true };
        },
      };
      const svc = new RecuperacionService(ds, usuarios as any, mail as any);
      await svc.generarYEnviar(c.email);
      const codigo = /^ {4}(\d{6})$/m.exec(correos[0])![1];
      const restablecer = (cod: string) =>
        svc.restablecer({
          email: c.email,
          codigo: cod,
          password_nueva: 'Nueva.Clave.123',
        });
      return { ...c, codigo, restablecer };
    }
    const distinto = (c: string) => (c === '000000' ? '111111' : '000000');

    it('cambia la clave una sola vez y cierra las sesiones', async () => {
      const p = await preparar();
      const antes = await usuario(p.uid);
      await p.restablecer(p.codigo);
      const despues = await usuario(p.uid);
      expect(await bcrypt.compare('Nueva.Clave.123', despues.password)).toBe(
        true,
      );
      expect(despues.token_version).toBe(antes.token_version + 1);
      await expect(p.restablecer(p.codigo)).rejects.toThrow('no es válido');
    });

    it('tras 5 intentos fallidos ni el código correcto sirve', async () => {
      const p = await preparar();
      for (let i = 0; i < 5; i++) {
        await expect(p.restablecer(distinto(p.codigo))).rejects.toThrow(
          'no es válido',
        );
      }
      await expect(p.restablecer(p.codigo)).rejects.toThrow('no es válido');
    });
  });
});
