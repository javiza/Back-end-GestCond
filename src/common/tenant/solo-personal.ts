import type { DataSource } from 'typeorm';
import { tipoUnidadDe } from '../terminologia/unidad';
import type { Consultable } from './membresia';

/**
 * En una empresa solo existen sesiones de administrador y de guardia: sus colaboradores se registran
 * como fichas, sin cuenta de acceso. Casas y departamentos no cambian. No se borra ningún dato: si la
 * organización vuelve a ser una comunidad, las cuentas anteriores vuelven a funcionar.
 */
export const MENSAJE_SOLO_PERSONAL =
  'En una empresa solo ingresan administradores y guardias.';

export async function esEmpresa(
  db: Consultable,
  condominioId: number,
): Promise<boolean> {
  return (
    (await tipoUnidadDe(db as unknown as DataSource, condominioId)) ===
    'empresa'
  );
}
