import { BadRequestException } from '@nestjs/common';

/**
 * Normaliza un teléfono a formato E.164 con "+". Acepta "+56 9 1234 5678", "56912345678" o el
 * celular chileno de 9 dígitos ("912345678"). Lanza 400 si no parece un número válido.
 */
export function normalizarTelefono(valor: string): string {
  let d = String(valor).replace(/\D/g, '');
  if (d.length === 9 && d.startsWith('9')) d = `56${d}`;
  if (d.length < 8 || d.length > 15) {
    throw new BadRequestException(
      'Teléfono inválido. Usa el formato +56912345678.',
    );
  }
  return `+${d}`;
}
