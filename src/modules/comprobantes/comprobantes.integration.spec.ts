import { DataSource } from 'typeorm';
import dataSource from '../../data-source';
import { ComprobantesService } from './comprobantes.service';

// Requiere una base ya migrada: REGISTERIA_TEST_DB=1
const describeDb = process.env.REGISTERIA_TEST_DB ? describe : describe.skip;

describeDb('Comprobantes (base de datos)', () => {
  let ds: DataSource;
  let cliente: number;
  const enviados: any[] = [];
  let falla = false;
  let svc: ComprobantesService;
  const pdf = Buffer.from('%PDF-1.4 prueba');
  const datos = {
    rut: '76086428-5',
    razon_social: 'Comunidad Prueba',
    giro: 'Administración',
    direccion: 'Calle 1',
    comuna: 'Chillán',
    email: 'admin@prueba.cl',
  };

  beforeAll(async () => {
    ds = await dataSource.initialize();
    await ds.query(`DELETE FROM comprobantes`);
    const [c] = await ds.query(
      `INSERT INTO condominios (nombre, slug) VALUES ('Facturas', 'facturas-' || floor(random()*1e9)) RETURNING id`,
    );
    cliente = c.id;
    svc = new ComprobantesService(ds, {
      enviarPlataforma: async (correo: any) => {
        enviados.push(correo);
        return falla ? { ok: false, error: 'Resend: caído' } : { ok: true };
      },
    } as any);
  });
  afterAll(async () => {
    await ds.query(`DELETE FROM comprobantes`);
    await ds.query(`DELETE FROM condominios WHERE id = $1`, [cliente]);
    await ds.destroy();
  });

  it('exige datos de facturación y un PDF real', async () => {
    const doc = {
      cliente_id: cliente,
      tipo: 'BOLETA' as const,
      folio: 1,
      monto: 1000,
    };
    await expect(svc.crear(doc, pdf)).rejects.toThrow(/datos de facturación/);
    await svc.guardarDatos(cliente, datos);
    await expect(svc.crear(doc, Buffer.from('hola'))).rejects.toThrow(/PDF/);
  });

  it('guarda el fallo, permite reintentar y no duplica folios', async () => {
    const doc = {
      cliente_id: cliente,
      tipo: 'FACTURA' as const,
      folio: 7,
      monto: 25000,
    };
    falla = true;
    const fallido = await svc.crear(doc, pdf);
    expect(fallido).toMatchObject({
      estado: 'FALLIDO',
      error: 'Resend: caído',
      intentos: 1,
    });
    falla = false;
    const ok = await svc.enviar(fallido.id);
    expect(ok).toMatchObject({ estado: 'ENVIADO', error: null, intentos: 2 });
    expect(enviados.at(-1).adjuntos[0]).toMatchObject({
      nombre: 'factura-7.pdf',
    });
    await expect(svc.crear(doc, pdf)).rejects.toThrow(/Ya existe/);
  });

  it('un cliente no descarga documentos de otro', async () => {
    const [d] = await svc.listar(cliente);
    await expect(svc.pdf(d.id, cliente + 1)).rejects.toThrow(/no existe/);
    expect((await svc.pdf(d.id, cliente)).archivo.equals(pdf)).toBe(true);
  });
});
