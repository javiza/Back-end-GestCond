import { BadRequestException } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';

/**
 * Los servidores de correo los escribe el administrador de cada condominio (y cualquiera puede
 * registrar un condominio), así que no se puede conectar a cualquier destino: se rechazan las
 * direcciones internas y los puertos que no son de correo, para que el backend no sirva para
 * explorar la red donde corre. COMMS_ALLOW_PRIVATE_HOSTS=true lo desactiva (solo desarrollo o un
 * servidor de correo propio dentro de la red).
 */
const privadas = new BlockList();
for (const [red, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  privadas.addSubnet(red, bits, 'ipv4');
}
// En IPv6 se acepta solo el rango público (2000::/3), sin los túneles que esconden una IPv4
const publicasV6 = new BlockList();
publicasV6.addSubnet('2000::', 3, 'ipv6');
const tunelesV6 = new BlockList();
tunelesV6.addSubnet('2001::', 32, 'ipv6');
tunelesV6.addSubnet('2002::', 16, 'ipv6');
tunelesV6.addSubnet('2001:db8::', 32, 'ipv6');

export const PUERTOS_SMTP = [25, 465, 587, 2525];
export const PUERTOS_IMAP = [143, 993];

export function redPrivadaPermitida(): boolean {
  return process.env.COMMS_ALLOW_PRIVATE_HOSTS === 'true';
}

export function esDireccionPublica(ip: string): boolean {
  const familia = isIP(ip);
  if (familia === 4) return !privadas.check(ip, 'ipv4');
  if (familia === 6) {
    return publicasV6.check(ip, 'ipv6') && !tunelesV6.check(ip, 'ipv6');
  }
  return false;
}

export interface DestinoSeguro {
  /** Dirección a la que se conecta (ya validada, para que no cambie entre validar y conectar). */
  host: string;
  /** Nombre para validar el certificado TLS. */
  servername?: string;
}

export async function resolverDestino(
  host: string,
  puerto: number,
  puertosValidos: number[],
  seguridad: string,
): Promise<DestinoSeguro> {
  const servername = isIP(host) ? undefined : host;
  if (redPrivadaPermitida()) return { host, servername };

  if (seguridad === 'NINGUNA') {
    throw new BadRequestException(
      'La conexión sin cifrado no está permitida: usa SSL/TLS o STARTTLS.',
    );
  }
  if (!puertosValidos.includes(puerto)) {
    throw new BadRequestException(
      `Puerto no permitido. Usa uno de: ${puertosValidos.join(', ')}.`,
    );
  }
  let direcciones: { address: string; family: number }[];
  try {
    direcciones = await lookup(host, { all: true });
  } catch {
    throw new BadRequestException(`No se encontró el servidor "${host}".`);
  }
  if (
    !direcciones.length ||
    direcciones.some((d) => !esDireccionPublica(d.address))
  ) {
    throw new BadRequestException(
      `El servidor "${host}" no es una dirección pública permitida.`,
    );
  }
  const elegida = direcciones.find((d) => d.family === 4) ?? direcciones[0];
  return { host: elegida.address, servername };
}
