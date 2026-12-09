import { createHmac } from 'crypto';
import { firmarFlow } from './flow.client';

describe('firmarFlow', () => {
  it('ordena por nombre, concatena nombre+valor y firma HMAC-SHA256 (ejemplo de la documentación)', () => {
    const params = { apiKey: 'XXXX-XXXX-XXXX', currency: 'CLP', amount: 5000 };
    const esperado = createHmac('sha256', 'secreto')
      .update('amount5000apiKeyXXXX-XXXX-XXXXcurrencyCLP')
      .digest('hex');
    expect(firmarFlow(params, 'secreto')).toBe(esperado);
  });

  it('el orden de entrada no cambia la firma', () => {
    expect(firmarFlow({ b: 2, a: 1 }, 'k')).toBe(
      firmarFlow({ a: 1, b: 2 }, 'k'),
    );
  });
});
