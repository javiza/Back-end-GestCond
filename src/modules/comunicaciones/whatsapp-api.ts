/**
 * Dirección de la API de Meta. La versión se puede cambiar con WHATSAPP_API_VERSION (Meta retira
 * las antiguas: la v20.0 dejó de existir en septiembre de 2026).
 */
export function urlGraph(ruta: string): string {
  const base = (
    process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com'
  ).replace(/\/+$/, '');
  const version = process.env.WHATSAPP_API_VERSION || 'v26.0';
  return `${base}/${version}/${ruta}`;
}
