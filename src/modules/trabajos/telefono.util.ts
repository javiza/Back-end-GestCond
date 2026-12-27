import { BadRequestException } from '@nestjs/common';

/**
 * Normaliza un teléfono a formato E.164 con "+". Acepta "+56 9 1234 5678", "56912345678" o el
 * celular chileno de 9 dígitos ("912345678"). Lanza 400 si no parece un número válido.
 */
export function normalizarTelefono(valor: string): string {
  let d = String(valor).replace(/\D/g, '');
  const conPrefijo = String(valor).trim().startsWith('+');
  // Número chileno de 9 dígitos: celular (9...) o fijo (2 a 7)
  if (!conPrefijo && /^[2-79]\d{8}$/.test(d)) d = `56${d}`;
  // Sin "+" se exige el código de país
  if (d.length < (conPrefijo ? 8 : 10) || d.length > 15) {
    throw new BadRequestException(
      'Teléfono inválido. Usa el formato +56912345678.',
    );
  }
  return `+${d}`;
}
