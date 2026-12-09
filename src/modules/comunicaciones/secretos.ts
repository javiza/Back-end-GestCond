import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'crypto';

/**
 * Cifrado de las credenciales guardadas (AES-256-GCM) y hash de los códigos de verificación.
 * La clave se deriva de COMMS_ENCRYPTION_KEY y, si no está, de JWT_SECRET. Si cambias la clave en
 * uso, las contraseñas y tokens ya guardados dejan de poder leerse: hay que volver a ingresarlos.
 */
function clave(uso: string): Buffer {
  const base = process.env.COMMS_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!base || base.length < 32) {
    throw new Error(
      'Define COMMS_ENCRYPTION_KEY (o JWT_SECRET) con al menos 32 caracteres.',
    );
  }
  return Buffer.from(hkdfSync('sha256', base, 'sentri', uso, 32));
}

/** `contexto` ata el texto cifrado a su fila y columna: copiado a otra, no se puede descifrar. */
export function cifrar(texto: string, contexto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave('credenciales'), iv);
  c.setAAD(Buffer.from(contexto));
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), datos]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64')))
    .join(':');
}

export function descifrar(cifrado: string, contexto: string): string {
  const [version, iv, tag, datos] = cifrado.split(':');
  if (version !== 'v1' || !iv || !tag || datos === undefined) {
    throw new Error('Formato de credencial no reconocido.');
  }
  const d = createDecipheriv(
    'aes-256-gcm',
    clave('credenciales'),
    Buffer.from(iv, 'base64'),
    { authTagLength: 16 },
  );
  d.setAAD(Buffer.from(contexto));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    d.update(Buffer.from(datos, 'base64')),
    d.final(),
  ]).toString('utf8');
}

export function hashCodigo(usuarioId: number, codigo: string): string {
  return createHmac('sha256', clave('codigos'))
    .update(`${usuarioId}:${codigo}`)
    .digest('hex');
}
