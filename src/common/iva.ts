export const IVA_PORCENTAJE = 19;

/** Los precios de los planes son NETOS: el IVA lo paga el comprador y se suma al cobrar. */
export function conIva(neto: number) {
  const iva = Math.round((neto * IVA_PORCENTAJE) / 100);
  return { neto, iva, total: neto + iva };
}

/** Desglose de un total que ya incluye IVA (boletas y facturas). */
export function desdeTotal(total: number) {
  const neto = Math.round((total * 100) / (100 + IVA_PORCENTAJE));
  return { neto, iva: total - neto, total };
}
