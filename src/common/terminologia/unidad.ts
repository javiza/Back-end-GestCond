import { DataSource } from 'typeorm';

export type TipoUnidad = 'casas' | 'departamentos' | 'empresa';

interface Vocabulario {
  singular: string;
  plural: string;
  genero: 'f' | 'm';
}

const VOCABULARIO: Record<TipoUnidad, Vocabulario> = {
  casas: { singular: 'casa', plural: 'casas', genero: 'f' },
  departamentos: {
    singular: 'departamento',
    plural: 'departamentos',
    genero: 'm',
  },
  empresa: { singular: 'destino', plural: 'destinos', genero: 'm' },
};

/** Solo para empresas: el resto del vocabulario de condominio. */
const RE_ORGANIZACION =
  /(^|[^\p{L}\d_/-])((?:(de|a)\s+)?(el|los|un|unos|este|estos|ese|esos|otro|otros|ningún)\s+|(del|al)\s+)?(condominios?|conjuntos?\s+habitacional(?:es)?)(?![\p{L}\d_/-])(\s+(?:nuev|registrad|cread|seleccionad|asignad|elegid|mism|eliminad|actualizad|preparad|pausad)(?:os?))?/giu;
const RE_RESIDENTE =
  /(^|[^\p{L}\d_/-])(residentes?|locatarios?)(?![\p{L}\d_/-])/giu;
const RE_ENCARGADO =
  /(^|[^\p{L}\d_/-])(dueños?|propietarios?)(?![\p{L}\d_/-])/giu;
const RE_FAMILIAR = /(^|[^\p{L}\d_/-])(familiar(?:es)?)(?![\p{L}\d_/-])/giu;
const RE_PARENTESCO = /(^|[^\p{L}\d_/.-])(parentesco)(?![\p{L}\d_/-])/giu;
const DET_FEMENINO: Record<string, string> = {
  el: 'la',
  los: 'las',
  un: 'una',
  unos: 'unas',
  este: 'esta',
  estos: 'estas',
  ese: 'esa',
  esos: 'esas',
  otro: 'otra',
  otros: 'otras',
  ningún: 'ninguna',
};

/** Solo para empresas: "delivery" → "encomienda" (femenino) y "conjunto" → "recinto". */
const RE_DELIVERY =
  /(^|[^\p{L}\d_/.-])((?:(de|a)\s+)?(el|los|un|unos|este|estos|ese|esos)\s+|(del|al)\s+)?(delivery|deliveries)(?![\p{L}\d_/-])/giu;
const RE_CONJUNTO =
  /(^|[^\p{L}\d_/.-])(?<!\ben\s)(conjuntos?)(?![\p{L}\d_/-])(?!\s+habitacional)/giu;

function traducirDelivery(
  _m: string,
  previo: string,
  articuloCompleto: string | undefined,
  prep: string | undefined,
  articulo: string | undefined,
  contraccion: string | undefined,
  sustantivo: string,
): string {
  let salida = previo;
  if (articuloCompleto) {
    const det = contraccion
      ? contraccion.toLowerCase() === 'del'
        ? 'de la'
        : 'a la'
      : `${prep ? prep.toLowerCase() + ' ' : ''}${DET_FEMENINO[articulo!.toLowerCase()]}`;
    salida += igualarMayusculas(articuloCompleto.trim(), det) + ' ';
  }
  return (
    salida +
    igualarMayusculas(
      sustantivo,
      /ies$/i.test(sustantivo) ? 'encomiendas' : 'encomienda',
    )
  );
}

function traducirOrganizacion(texto: string): string {
  return texto
    .replace(RE_DELIVERY, traducirDelivery)
    .replace(
      RE_CONJUNTO,
      (_m: string, previo: string, p: string) =>
        previo + igualarMayusculas(p, /s$/i.test(p) ? 'recintos' : 'recinto'),
    )
    .replace(
      RE_ORGANIZACION,
      (
        _m: string,
        previo: string,
        articuloCompleto: string | undefined,
        prep: string | undefined,
        articulo: string | undefined,
        contraccion: string | undefined,
        sustantivo: string,
        adjetivo: string | undefined,
      ) => {
        const plural = /s$/i.test(sustantivo.split(/\s+/)[0]);
        let salida = previo;
        if (articuloCompleto) {
          const det = contraccion
            ? contraccion.toLowerCase() === 'del'
              ? 'de la'
              : 'a la'
            : `${prep ? prep.toLowerCase() + ' ' : ''}${DET_FEMENINO[(articulo as string).toLowerCase()]}`;
          salida += igualarMayusculas(articuloCompleto.trim(), det) + ' ';
        }
        salida += igualarMayusculas(
          sustantivo,
          plural ? 'empresas' : 'empresa',
        );
        if (adjetivo) salida += adjetivo.replace(/o(s?)$/i, 'a$1');
        return salida;
      },
    )
    .replace(
      RE_RESIDENTE,
      (_m: string, previo: string, palabra: string) =>
        previo +
        igualarMayusculas(
          palabra,
          /s$/i.test(palabra) ? 'colaboradores' : 'colaborador',
        ),
    )
    .replace(
      RE_FAMILIAR,
      (_m: string, previo: string, p: string) =>
        previo +
        igualarMayusculas(p, /es$/i.test(p) ? 'integrantes' : 'integrante'),
    )
    .replace(
      RE_PARENTESCO,
      (_m: string, previo: string, p: string) =>
        previo + igualarMayusculas(p, 'cargo'),
    )
    .replace(
      RE_ENCARGADO,
      (_m: string, previo: string, palabra: string) =>
        previo +
        igualarMayusculas(
          palabra,
          /s$/i.test(palabra) ? 'encargados' : 'encargado',
        ),
    );
}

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

  const traducido = texto.replace(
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
  return tipo === 'empresa' ? traducirOrganizacion(traducido) : traducido;
}

/** Traduce un texto fijo (nunca datos escritos por personas) según el tipo de la organización. */
export async function traducirPara(
  dataSource: DataSource,
  condominioId: number,
  texto: string,
): Promise<string> {
  return traducirUnidad(texto, await tipoUnidadDe(dataSource, condominioId));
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
    return t === 'empresa' || t === 'departamentos' || t === 'casas' ? t : null;
  } catch {
    return null;
  }
}
