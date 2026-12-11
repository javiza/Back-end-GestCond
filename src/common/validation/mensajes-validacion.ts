import { BadRequestException, ValidationError } from '@nestjs/common';

/** Nombre legible de cada campo que llega por DTO. Agrega aquí los que falten. */
const ETIQUETAS: Record<string, string> = {
  patente: 'Patente',
  marca: 'Marca',
  modelo: 'Modelo',
  color: 'Color',
  tipo_vehiculo: 'Tipo de vehículo',
  id_casa: 'Casa',
  id_residente: 'Residente',
  id_familiar: 'Familiar',
  nombre: 'Nombre',
  rut: 'RUT',
  email: 'Correo',
  telefono: 'Teléfono',
  parentesco: 'Parentesco',
  password: 'Contraseña',
};

/**
 * Traduce un mensaje por defecto de class-validator. Si el DTO trae un mensaje propio
 * (por ejemplo 'Formato de RUT inválido.') no empieza con el nombre del campo y se deja tal cual.
 */
function traducir(campo: string, constraint: string, original: string): string {
  const et = ETIQUETAS[campo] ?? campo;
  if (constraint === 'whitelistValidation') {
    return `El campo «${campo}» no es reconocido por el servidor (¿backend desactualizado?).`;
  }
  if (!original.startsWith(campo)) return original;

  switch (constraint) {
    case 'isNotEmpty':
      return `${et}: es obligatorio.`;
    case 'isString':
      return `${et}: debe ser texto.`;
    case 'isInt':
    case 'isNumber':
      return `${et}: debe ser un número válido.`;
    case 'isBoolean':
      return `${et}: debe ser verdadero o falso.`;
    case 'isEmail':
      return `${et}: no es un correo válido.`;
    case 'isArray':
      return `${et}: debe ser una lista.`;
    case 'isEnum':
    case 'isIn':
      return `${et}: el valor elegido no es válido.`;
    case 'min': {
      const n = original.match(/not be less than (-?\d+)/)?.[1];
      return `${et}: debe ser ${n === '1' ? 'una selección válida' : `mayor o igual a ${n}`}.`;
    }
    case 'max': {
      const n = original.match(/not be greater than (-?\d+)/)?.[1];
      return `${et}: no puede ser mayor a ${n}.`;
    }
    case 'length': {
      const m = original.match(/between (\d+) and (\d+)/);
      if (m) return `${et}: debe tener entre ${m[1]} y ${m[2]} caracteres.`;
      const min = original.match(/longer than or equal to (\d+)/)?.[1];
      if (min) return `${et}: debe tener al menos ${min} caracteres.`;
      const max = original.match(/shorter than or equal to (\d+)/)?.[1];
      if (max) return `${et}: no puede superar los ${max} caracteres.`;
      return `${et}: largo inválido.`;
    }
    case 'minLength': {
      const n = original.match(/(\d+)/)?.[1];
      return `${et}: debe tener al menos ${n} caracteres.`;
    }
    case 'maxLength': {
      const n = original.match(/(\d+)/)?.[1];
      return `${et}: no puede superar los ${n} caracteres.`;
    }
    default:
      return original;
  }
}

function aplanar(errores: ValidationError[], prefijo = ''): string[] {
  return errores.flatMap((e) => {
    const ruta = prefijo ? `${prefijo}.${e.property}` : e.property;
    const propios = Object.entries(e.constraints ?? {}).map(([k, msg]) =>
      traducir(e.property, k, msg),
    );
    const hijos = e.children?.length ? aplanar(e.children, ruta) : [];
    return [...propios, ...hijos];
  });
}

/** Úsalo en `new ValidationPipe({ exceptionFactory: fabricaErroresValidacion })`. */
export function fabricaErroresValidacion(errores: ValidationError[]) {
  return new BadRequestException(aplanar(errores));
}
