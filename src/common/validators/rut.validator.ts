import { Transform } from 'class-transformer';
import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * "23.660.069-6", " 23660069-6 ", "236600696" o "23.660.069-k" → "23660069-6" / "23660069-K".
 * Si el texto no parece un RUT (letras, símbolos raros, muy corto) se devuelve tal cual,
 * para que la validación del DTO lo rechace en vez de "arreglarlo" a algo que no escribió la persona.
 */
export function normalizarRutEntrada(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const texto = value.trim();
  if (!/^[0-9][0-9.\s]*-?\s*[0-9kK]$/.test(texto)) return value;
  const limpio = texto.replace(/[^0-9kK]/g, '').toUpperCase();
  return limpio.length > 1
    ? `${limpio.slice(0, -1)}-${limpio.slice(-1)}`
    : value;
}

/** Acepta el RUT con o sin puntos/guion y lo deja en formato "12345678-9" antes de validar y guardar. */
export function NormalizarRut() {
  return Transform(({ value }) => normalizarRutEntrada(value));
}

/** Módulo 11: comprueba que el dígito verificador corresponda al cuerpo. Espera "12345678-9" (sin puntos). */
export function rutTieneDvCorrecto(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{7,8}-[0-9Kk]$/.test(value))
    return false;
  const [cuerpo, dv] = value.split('-');
  let suma = 0;
  let multiplo = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += parseInt(cuerpo.charAt(i), 10) * multiplo;
    multiplo = multiplo < 7 ? multiplo + 1 : 2;
  }
  const esperado = 11 - (suma % 11);
  const dvFinal =
    esperado === 11 ? '0' : esperado === 10 ? 'K' : String(esperado);
  return dvFinal === dv.toUpperCase();
}

/** RUT chileno con formato "12345678-9" y dígito verificador correcto. Usar junto a @NormalizarRut(). */
export function IsRutChileno(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isRutChileno',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: { validate: (value: unknown) => rutTieneDvCorrecto(value) },
    });
  };
}

/** Igual que IsRutChileno, pero también acepta cadena vacía (campos donde "" significa "sin RUT"). */
export function IsRutChilenoOpcional(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isRutChilenoOpcional',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => value === '' || rutTieneDvCorrecto(value),
      },
    });
  };
}
