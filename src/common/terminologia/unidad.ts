import { DataSource } from 'typeorm';

export type TipoUnidad = 'casas' | 'habitaciones' | 'departamentos';

interface Vocabulario {
  singular: string;
  plural: string;
  genero: 'f' | 'm';
}

const VOCABULARIO: Record<TipoUnidad, Vocabulario> = {
  casas: { singular: 'casa', plural: 'casas', genero: 'f' },
  habitaciones: { singular: 'habitación', plural: 'habitaciones', genero: 'f' },
  departamentos: {
    singular: 'departamento',
    plural: 'departamentos',
    genero: 'm',
  },
};

const DET_MASCULINO: Record<string, string> = {
  la: 'el',
  las: 'los',
  una: 'un',
  unas: 'unos',
  esta: 'este',
  estas: 'estos',
  esa: 'ese',
  esas: 'esos',
  otra: 'otro',
  otras: 'otros',
  ninguna: 'ningún',
  cada: 'cada',
};

/** Misma regla que el front (terminologia.service.ts): palabra completa, nunca dentro de identificadores. */
const RE_UNIDAD =
  /(^|[^\p{L}\d_/-])((?:(de|a)\s+)?(la|las|una|unas|esta|estas|esa|esas|otra|otras|ninguna|cada)\s+)?(casas?|viviendas?)(?![\p{L}\d_/-])(\s+(?:nuev|registrad|cread|seleccionad|asignad|elegid|mism|eliminad|actualizad)(?:as?))?/giu;

function igualarMayusculas(original: string, nuevo: string): string {
  if (original.length > 1 && original === original.toUpperCase())
    return nuevo.toUpperCase();
  if (original[0] === original[0].toUpperCase())
    return nuevo[0].toUpperCase() + nuevo.slice(1);
  return nuevo;
}

/** Cambia "casa(s)"/"vivienda(s)" por el nombre que eligió el condominio, cuidando artículos y género. */
export function traducirUnidad(
  texto: string,
  tipo: TipoUnidad | null | undefined,
): string {
  if (!texto || !tipo || tipo === 'casas') return texto;
  const v = VOCABULARIO[tipo];
  if (!v) return texto;

  return texto.replace(
    RE_UNIDAD,
    (
      _m: string,
      previo: string,
      articuloCompleto: string | undefined,
      prep: string | undefined,
      articulo: string | undefined,
      sustantivo: string,
      adjetivo: string | undefined,
    ) => {
      const plural = /s$/i.test(sustantivo);
      const nuevo = igualarMayusculas(
        sustantivo,
        plural ? v.plural : v.singular,
      );
      let salida = previo;

      if (articuloCompleto && articulo) {
        if (v.genero === 'f') {
          salida += articuloCompleto;
        } else {
          const art = articulo.toLowerCase();
          const masc = DET_MASCULINO[art] ?? art;
          let det: string;
          if (prep && art === 'la')
            det = prep.toLowerCase() === 'de' ? 'del' : 'al';
          else if (prep) det = `${prep} ${masc}`;
          else det = masc;
          const primera = (prep ?? articulo)[0];
          det =
            primera === primera.toUpperCase()
              ? det[0].toUpperCase() + det.slice(1)
              : det;
          salida += det + ' ';
        }
      }
      salida += nuevo;
      if (adjetivo)
        salida +=
          v.genero === 'm' ? adjetivo.replace(/a(s?)$/i, 'o$1') : adjetivo;
      return salida;
    },
  );
}

/** Tipo de unidad del condominio (null = aún no elegido → se sigue diciendo "casas"). */
export async function tipoUnidadDe(
  dataSource: DataSource,
  condominioId: number,
): Promise<TipoUnidad | null> {
  try {
    const rows = await dataSource.query(
      `SELECT tipo_unidad FROM condominios WHERE id = $1`,
      [condominioId],
    );
    const t = rows?.[0]?.tipo_unidad;
    return t === 'habitaciones' || t === 'departamentos' || t === 'casas'
      ? t
      : null;
  } catch {
    return null;
  }
}
