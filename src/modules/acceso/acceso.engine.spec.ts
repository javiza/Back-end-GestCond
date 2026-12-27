import {
  construirPlan,
  enmascararTelefono,
  normalizarTelefono,
  segundosRestantes,
  CONFIG_POR_DEFECTO,
} from './acceso.types';
import { WhatsAppService } from './whatsapp.service';
import { createHmac } from 'crypto';

describe('Motor de contingencia (funciones puras)', () => {
  it('plan por defecto: solo la llamada al principal (WhatsApp avisa, no autoriza)', () => {
    expect(
      construirPlan(CONFIG_POR_DEFECTO, { principal: true, segundo: true }).map(
        (p) => p.tipo,
      ),
    ).toEqual(['LLAMADA_PRINCIPAL']);
  });

  it('con segundo responsable habilitado se agrega su llamada', () => {
    const plan = construirPlan(
      { ...CONFIG_POR_DEFECTO, usa_segundo_responsable: true },
      { principal: true, segundo: true },
    );
    expect(plan.map((p) => p.tipo)).toEqual([
      'LLAMADA_PRINCIPAL',
      'LLAMADA_SEGUNDO',
    ]);
  });

  it('sin contactos no inventa pasos y respeta el tiempo configurado', () => {
    expect(
      construirPlan(CONFIG_POR_DEFECTO, { principal: false, segundo: false }),
    ).toEqual([]);
    expect(
      construirPlan(
        { ...CONFIG_POR_DEFECTO, espera_llamada_seg: 45 },
        { principal: true, segundo: false },
      ),
    ).toEqual([{ tipo: 'LLAMADA_PRINCIPAL', espera_seg: 45 }]);
  });

  it('segundosRestantes', () => {
    const t0 = new Date('2026-01-01T00:00:00Z');
    const paso = { tipo: 'WHATSAPP_PRINCIPAL' as const, espera_seg: 60 };
    expect(segundosRestantes(paso, t0, new Date(t0.getTime() + 20_000))).toBe(
      40,
    );
    expect(
      segundosRestantes(paso, t0, new Date(t0.getTime() + 90_000)),
    ).toBeLessThanOrEqual(0);
    expect(segundosRestantes(undefined, t0, t0)).toBeNull();
  });

  it('normaliza teléfonos chilenos y rechaza basura', () => {
    expect(normalizarTelefono('+56 9 9876 5432')).toBe('+56998765432');
    expect(normalizarTelefono('998765432')).toBe('+56998765432');
    expect(normalizarTelefono('56998765432')).toBe('+56998765432');
    expect(normalizarTelefono('abc')).toBeNull();
    expect(normalizarTelefono(null)).toBeNull();
    expect(enmascararTelefono('+56998765432')).toBe('+56******432');
  });
});

describe('WhatsAppService', () => {
  const OLD = { ...process.env };
  afterEach(() => {
    process.env = { ...OLD };
  });

  it('sin configurar devuelve ok:false (nunca lanza ni autoriza)', async () => {
    delete process.env.WHATSAPP_TOKEN;
    const r = await new WhatsAppService().enviar({
      telefono: '+56998765432',
      texto: 'x',
    });
    expect(r.ok).toBe(false);
  });

  it('valida la firma HMAC del webhook', () => {
    process.env.WHATSAPP_APP_SECRET = 's3cr3t';
    const wa = new WhatsAppService();
    const body = Buffer.from('{"a":1}');
    const firma =
      'sha256=' + createHmac('sha256', 's3cr3t').update(body).digest('hex');
    expect(wa.firmaValida(body, firma)).toBe(true);
    expect(wa.firmaValida(body, 'sha256=' + '0'.repeat(64))).toBe(false);
    expect(wa.firmaValida(Buffer.from('{"a":2}'), firma)).toBe(false);
    expect(wa.firmaValida(body, undefined)).toBe(false);
    delete process.env.WHATSAPP_APP_SECRET;
    expect(wa.firmaValida(body, firma)).toBe(false);
  });
});
