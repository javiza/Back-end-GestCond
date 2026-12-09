import { coincide, limpiarBusqueda, normalizar } from './busqueda.util';

describe('busqueda.util', () => {
  it('ignora mayúsculas y tildes', () => {
    expect(normalizar('  María PÉREZ ')).toBe('maria perez');
    expect(coincide('maria', ['María Pérez'])).toBe(true);
  });

  it('una búsqueda vacía coincide con todo', () => {
    expect(coincide('', ['cualquier cosa'])).toBe(true);
    expect(coincide('   ', [])).toBe(true);
  });

  it('todas las palabras deben aparecer, aunque estén en campos distintos', () => {
    const campos = ['Los Lirios 123', 'María Pérez', 'Toyota Yaris'];
    expect(coincide('lirios toyota', campos)).toBe(true);
    expect(coincide('lirios honda', campos)).toBe(false);
  });

  it('tolera campos nulos o indefinidos', () => {
    expect(coincide('abc', [null, undefined, 'ABC123'])).toBe(true);
    expect(coincide('abc', [null, undefined])).toBe(false);
  });

  it('limpia y acota el texto recibido por query string', () => {
    expect(limpiarBusqueda('  hola ')).toBe('hola');
    expect(limpiarBusqueda(undefined)).toBe('');
    expect(limpiarBusqueda(['a'])).toBe('');
    expect(limpiarBusqueda('x'.repeat(500))).toHaveLength(100);
  });
});
