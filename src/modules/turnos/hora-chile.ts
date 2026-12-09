/** Fecha/hora actual en Chile, como Date "ingenuo" (los campos son timestamp sin zona). */
export function ahoraChile(): Date {
  return new Date(
    new Date()
      .toLocaleString('sv-SE', { timeZone: 'America/Santiago' })
      .replace(' ', 'T'),
  );
}
