import { cifrar, descifrar, hashCodigo } from './secretos';
import {
  esDireccionPublica,
  PUERTOS_SMTP,
  resolverDestino,
} from './red-segura';

describe('Comunicaciones: secretos y destinos permitidos', () => {
  const entorno = { ...process.env };
  beforeEach(() => {
    process.env.COMMS_ENCRYPTION_KEY = 'clave-de-prueba-0123456789-0123456789';
    delete process.env.COMMS_ALLOW_PRIVATE_HOSTS;
  });
  afterAll(() => {
    process.env = entorno;
  });

  it('cifra sin dejar el texto a la vista y descifra solo en su contexto', () => {
    const c = cifrar('mi-clave', '1:smtp_password');
    expect(c).not.toContain('mi-clave');
    expect(descifrar(c, '1:smtp_password')).toBe('mi-clave');
    expect(() => descifrar(c, '2:smtp_password')).toThrow();
  });

  it('el hash del código depende del usuario', () => {
    expect(hashCodigo(1, '123456')).not.toBe(hashCodigo(2, '123456'));
  });

  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '2002:7f00:1::',
  ])('rechaza la dirección interna %s', (ip) => {
    expect(esDireccionPublica(ip)).toBe(false);
  });

  it('acepta direcciones públicas', () => {
    expect(esDireccionPublica('8.8.8.8')).toBe(true);
    expect(esDireccionPublica('2606:4700::1111')).toBe(true);
  });

  it('no conecta a la red interna, a puertos ajenos ni sin cifrado', async () => {
    await expect(
      resolverDestino('127.0.0.1', 587, PUERTOS_SMTP, 'STARTTLS'),
    ).rejects.toThrow(/pública/);
    await expect(
      resolverDestino('localhost', 587, PUERTOS_SMTP, 'STARTTLS'),
    ).rejects.toThrow(/pública/);
    await expect(
      resolverDestino('8.8.8.8', 5432, PUERTOS_SMTP, 'STARTTLS'),
    ).rejects.toThrow(/Puerto/);
    await expect(
      resolverDestino('8.8.8.8', 587, PUERTOS_SMTP, 'NINGUNA'),
    ).rejects.toThrow(/cifrado/);
    await expect(
      resolverDestino('8.8.8.8', 587, PUERTOS_SMTP, 'STARTTLS'),
    ).resolves.toEqual({ host: '8.8.8.8', servername: undefined });
  });
});
