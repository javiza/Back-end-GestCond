import { conIva, desdeTotal } from './iva';

describe('IVA 19%', () => {
  it('suma el IVA al precio neto del plan, en pesos enteros', () => {
    expect(conIva(39990)).toEqual({ neto: 39990, iva: 7598, total: 47588 });
  });
  it('desglosar el total devuelve los mismos montos', () => {
    expect(desdeTotal(47588)).toEqual({ neto: 39990, iva: 7598, total: 47588 });
  });
});
