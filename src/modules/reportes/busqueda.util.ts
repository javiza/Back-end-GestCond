/**
 * Búsqueda de texto compartida por los Excel filtrados. Misma regla que usa el front en pantalla:
 * sin mayúsculas ni tildes, y cada palabra escrita debe aparecer en algún campo de la fila.
 */
/** Convierte cualquier valor a texto sin caer en "[object Object]". */
export function aTexto(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor;
  if (valor instanceof Date) return valor.toISOString();
  if (
    typeof valor === 'number' ||
    typeof valor === 'boolean' ||
    typeof valor === 'bigint'
  ) {
    return String(valor);
  }
  return JSON.stringify(valor) ?? '';
}

export function normalizar(valor: unknown): string {
  return aTexto(valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Limpia el texto de búsqueda recibido por query string (máx. 100 caracteres). */
export function limpiarBusqueda(q: unknown): string {
  return typeof q === 'string' ? q.trim().slice(0, 100) : '';
}

/** true si la búsqueda está vacía o todas sus palabras aparecen en alguno de los campos. */
export function coincide(q: string, campos: unknown[]): boolean {
  const palabras = normalizar(q).split(/\s+/).filter(Boolean);
  if (!palabras.length) return true;
  const texto = normalizar(campos.map((c) => normalizar(c)).join(' '));
  return palabras.every((p) => texto.includes(p));
}
