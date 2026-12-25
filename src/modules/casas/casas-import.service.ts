import {
  esEmpresa,
  MENSAJE_SOLO_PERSONAL,
} from '../../common/tenant/solo-personal';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import * as ExcelJS from 'exceljs';
import { RolUsuario, Usuario } from '../usuarios/entities/usuarios.entity';
import { sincronizarFicha } from '../usuarios/ficha-sync';
import { tipoUnidadDe, traducirUnidad } from '../../common/terminologia/unidad';

/** El dueño de la fila ya existe en la base: se omite la fila completa. */
class FilaRepetida extends Error {}

/** Máximo de filas por archivo (cada fila crea un usuario con hash bcrypt: es costoso). */
export const MAX_FILAS_IMPORTACION = 300;

export interface ResultadoFila {
  fila: number;
  /** Dirección de la casa (ej. "Los Lirios 123"). */
  casa: string;
  nombre: string;
  rut: string;
  email: string;
  /** 'omitido' = ya estaba registrado en la base: no se agrega ni se considera error. */
  estado: 'creado' | 'error' | 'omitido';
  mensaje: string;
  vehiculos_creados?: number;
  /** Contraseña temporal. Solo viene en filas creadas y solo en esta respuesta. */
  password?: string;
}

export interface ResultadoImportacion {
  total: number;
  creados: number;
  con_error: number;
  omitidos: number;
  casas_creadas: number;
  resultados: ResultadoFila[];
}

interface FilaExcel {
  fila: number;
  nombre: string;
  rut: string;
  email: string;
  telefono: string;
  direccion: string;
  /** Texto crudo de la columna de vehículos (patentes separadas por coma). */
  vehiculos: string;
}

/** Nombre de columna -> clave interna. Se acepta sin tildes, en mayúsculas y con espacios. */
const ALIAS_COLUMNAS: Record<string, keyof Omit<FilaExcel, 'fila'>> = {
  direccion: 'direccion',
  direccion_casa: 'direccion',
  casa: 'direccion',
  // nombres alternativos según lo que eligió el condominio (el archivo descargado se puede volver a subir)
  direccion_departamento: 'direccion',
  direccion_habitacion: 'direccion',
  direccion_vivienda: 'direccion',
  departamento: 'direccion',
  habitacion: 'direccion',
  vivienda: 'direccion',
  direccion_destino: 'direccion',
  destino: 'direccion',
  lugar: 'direccion',
  nombre: 'nombre',
  nombre_dueno: 'nombre',
  dueno: 'nombre',
  propietario: 'nombre',
  nombre_propietario: 'nombre',
  rut: 'rut',
  rut_dueno: 'rut',
  email: 'email',
  correo: 'email',
  correo_electronico: 'email',
  telefono: 'telefono',
  fono: 'telefono',
  celular: 'telefono',
  vehiculos: 'vehiculos',
  vehiculos_registrados: 'vehiculos',
  patentes: 'vehiculos',
  patente: 'vehiculos',
};

const COLUMNAS_OBLIGATORIAS: (keyof Omit<FilaExcel, 'fila'>)[] = [
  'nombre',
  'rut',
  'email',
  'direccion',
];

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizarEncabezado(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** El valor de una celda de exceljs puede ser texto, número, fecha, hipervínculo o texto enriquecido. */
function celdaATexto(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'object') {
    if ('text' in valor && valor.text !== undefined)
      return celdaATexto(valor.text);
    if ('richText' in valor) return valor.richText.map((t) => t.text).join('');
    if ('result' in valor && valor.result !== undefined)
      return celdaATexto(valor.result);
    if (valor instanceof Date) return valor.toISOString();
    return '';
  }
  return String(valor).trim();
}

/** "12.345.678-9", "12345678 9" o "123456789" -> "12345678-9". Devuelve '' si no se puede. */
export function normalizarRut(crudo: string): string {
  const limpio = crudo.replace(/[.\s-]/g, '').toUpperCase();
  if (!/^\d{7,8}[0-9K]$/.test(limpio)) return '';
  return `${limpio.slice(0, -1)}-${limpio.slice(-1)}`;
}

export function rutValido(rut: string): boolean {
  if (!/^\d{7,8}-[0-9K]$/.test(rut)) return false;
  const [cuerpo, dv] = rut.split('-');
  let suma = 0;
  let multiplo = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += parseInt(cuerpo.charAt(i), 10) * multiplo;
    multiplo = multiplo < 7 ? multiplo + 1 : 2;
  }
  const esperado = 11 - (suma % 11);
  const dvFinal =
    esperado === 11 ? '0' : esperado === 10 ? 'K' : String(esperado);
  return dvFinal === dv;
}

/** "ab-cd 12" -> "ABCD12". */
export function normalizarPatente(crudo: string): string {
  return crudo.replace(/[\s.-]/g, '').toUpperCase();
}

/** Separa la celda de vehículos ("AB1234, cd-56 78; EF9012") en patentes normalizadas y sin repetir. */
export function parsearPatentes(texto: string): string[] {
  const vistas = new Set<string>();
  for (const trozo of texto.split(/[,;\n/]+/)) {
    const p = normalizarPatente(trozo);
    if (p) vistas.add(p);
  }
  return [...vistas];
}

/** Contraseña temporal que cumple la política de usuarios (mayúscula, minúscula, número y símbolo). */
export function generarPasswordTemporal(): string {
  const mayus = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const minus = 'abcdefghijkmnpqrstuvwxyz';
  const nums = '23456789';
  const simbolos = '!@#$%*?';
  const todos = mayus + minus + nums + simbolos;
  const pick = (s: string) => s[randomInt(s.length)];
  const chars = [pick(mayus), pick(minus), pick(nums), pick(simbolos)];
  while (chars.length < 12) chars.push(pick(todos));
  // mezcla Fisher-Yates con aleatoriedad criptográfica
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

@Injectable()
export class CasasImportService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Plantilla .xlsx con las columnas esperadas, un ejemplo y las instrucciones. */
  async generarPlantilla(condominioId: number): Promise<Buffer> {
    const tipo = await tipoUnidadDe(this.dataSource, condominioId);
    // La carga masiva crea cuentas de locatario, que en una empresa no existen.
    if (tipo === 'empresa')
      throw new BadRequestException(MENSAJE_SOLO_PERSONAL);
    const t = (texto: string) => traducirUnidad(texto, tipo);
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet(t('Casas y dueños'));
    hoja.columns = [
      { header: 'nombre_dueno', key: 'nombre', width: 28 },
      { header: 'rut', key: 'rut', width: 14 },
      { header: 'email', key: 'email', width: 30 },
      { header: 'telefono', key: 'telefono', width: 18 },
      { header: 'direccion_casa', key: 'direccion', width: 34 },
      { header: 'vehiculos_registrados', key: 'vehiculos', width: 30 },
    ];
    hoja.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hoja.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF001B87' },
    };
    hoja.addRow({
      nombre: 'Juan Pérez González',
      rut: '12345678-5',
      email: 'juan.perez@correo.cl',
      telefono: '+56 9 9876 5432',
      direccion: 'Los Lirios 123',
      vehiculos: 'ABCD12, EFGH34',
    });
    // RUT, teléfono y patentes como texto para que Excel no los convierta
    hoja.getColumn('rut').numFmt = '@';
    hoja.getColumn('telefono').numFmt = '@';
    hoja.getColumn('vehiculos').numFmt = '@';
    hoja.views = [{ state: 'frozen', ySplit: 1 }];

    const info = wb.addWorksheet('Instrucciones');
    info.getColumn(1).width = 110;
    [
      'Cada fila es una casa con su dueño. Borra la fila de ejemplo antes de subir el archivo.',
      `Máximo ${MAX_FILAS_IMPORTACION} filas por archivo.`,
      'Columnas: nombre_dueno, rut, email, telefono, direccion_casa y vehiculos_registrados.',
      'Obligatorias: nombre_dueno, rut, email y direccion_casa. telefono y vehiculos_registrados son opcionales.',
      'direccion_casa es la dirección de la vivienda (calle, avenida o pasaje + número), por ejemplo "Los Lirios 123". No es la dirección del condominio.',
      'vehiculos_registrados: las patentes de la casa separadas por coma (ej. ABCD12, EFGH34). Quedan registradas a nombre del dueño.',
      'El RUT puede ir con o sin puntos y con guion (12.345.678-5).',
      'Si ya existe una casa con esa dirección en tu condominio se usa tal cual; si no, se crea.',
      'Todas las personas del archivo se registran como DUEÑO de la casa y reciben acceso con rol locatario.',
      'Cada una recibe una contraseña temporal que se muestra una sola vez al terminar la carga.',
      'Si el dueño (RUT o correo) ya está registrado en este condominio, la fila se omite y no se modifica nada (si es el mismo dueño de otro condominio, se le agrega este); las patentes que ya existen también se omiten.',
      'Las filas con error no se cargan; el resto sí. Puedes corregir las filas con error y subir solo esas.',
    ].forEach((linea) => info.addRow([t(linea)]));

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Lee el xlsx y devuelve las filas con datos (la fila 1 es el encabezado). */
  private async leerArchivo(buffer: Buffer): Promise<FilaExcel[]> {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequestException(
        'No se pudo leer el archivo. Sube un Excel .xlsx válido (puedes usar la plantilla).',
      );
    }
    const hoja = wb.worksheets[0];
    if (!hoja) throw new BadRequestException('El archivo no tiene hojas.');

    const columnas = new Map<keyof Omit<FilaExcel, 'fila'>, number>();
    hoja.getRow(1).eachCell((celda, col) => {
      const clave =
        ALIAS_COLUMNAS[normalizarEncabezado(celdaATexto(celda.value))];
      if (clave && !columnas.has(clave)) columnas.set(clave, col);
    });
    const faltan = COLUMNAS_OBLIGATORIAS.filter((c) => !columnas.has(c));
    if (faltan.length) {
      throw new BadRequestException(
        `Faltan columnas en la primera fila: ${faltan.join(', ')}. Usa la plantilla.`,
      );
    }

    const filas: FilaExcel[] = [];
    for (let n = 2; n <= hoja.rowCount; n++) {
      const row = hoja.getRow(n);
      const leer = (k: keyof Omit<FilaExcel, 'fila'>) => {
        const col = columnas.get(k);
        return col ? celdaATexto(row.getCell(col).value) : '';
      };
      const fila: FilaExcel = {
        fila: n,
        nombre: leer('nombre'),
        rut: leer('rut'),
        email: leer('email'),
        telefono: leer('telefono'),
        direccion: leer('direccion'),
        vehiculos: leer('vehiculos'),
      };
      // se saltan las filas totalmente vacías
      if (
        Object.values(fila)
          .slice(1)
          .every((v) => !v)
      )
        continue;
      filas.push(fila);
    }
    if (!filas.length) {
      throw new BadRequestException('El archivo no tiene filas con datos.');
    }
    if (filas.length > MAX_FILAS_IMPORTACION) {
      throw new BadRequestException(
        `El archivo tiene ${filas.length} filas; el máximo es ${MAX_FILAS_IMPORTACION}. Divídelo en varios archivos.`,
      );
    }
    return filas;
  }

  /** Devuelve el mensaje de error de la fila, o null si es válida. Normaliza rut/email en sitio. */
  private validarFila(f: FilaExcel): string | null {
    const errores: string[] = [];
    f.direccion = f.direccion.replace(/\s+/g, ' ').trim();
    if (!f.direccion) errores.push('falta la dirección de la casa');
    else if (f.direccion.length > 150)
      errores.push('la dirección o número no puede superar los 150 caracteres');
    if (!f.nombre) errores.push('falta el nombre del dueño');
    else if (f.nombre.length > 100)
      errores.push('el nombre tiene máximo 100 caracteres');

    const rut = normalizarRut(f.rut);
    if (!rut || !rutValido(rut)) errores.push('RUT inválido');
    else f.rut = rut;

    f.email = f.email.toLowerCase();
    if (!REGEX_EMAIL.test(f.email) || f.email.length > 100)
      errores.push('correo inválido');
    if (f.telefono && (f.telefono.length < 6 || f.telefono.length > 20))
      errores.push('el teléfono debe tener entre 6 y 20 caracteres');
    for (const p of parsearPatentes(f.vehiculos)) {
      if (!/^[A-Z0-9]{5,10}$/.test(p))
        errores.push(`patente inválida (${p}): usa de 5 a 10 letras o números`);
    }
    return errores.length ? errores.join('; ') : null;
  }

  async importar(
    buffer: Buffer,
    condominioId: number,
  ): Promise<ResultadoImportacion> {
    if (await esEmpresa(this.dataSource, condominioId)) {
      throw new BadRequestException(MENSAJE_SOLO_PERSONAL);
    }
    const filas = await this.leerArchivo(buffer);
    const resultados: ResultadoFila[] = [];
    const vistosRut = new Set<string>();
    const vistosEmail = new Set<string>();
    const vistasPatentes = new Set<string>();
    let casasCreadas = 0;

    for (const f of filas) {
      const base = (): ResultadoFila => ({
        fila: f.fila,
        casa: f.direccion,
        nombre: f.nombre,
        rut: f.rut,
        email: f.email,
        estado: 'error',
        mensaje: '',
      });
      const errorValidacion = this.validarFila(f);
      if (errorValidacion) {
        resultados.push({
          ...base(),
          rut: f.rut,
          email: f.email,
          mensaje: errorValidacion,
        });
        continue;
      }
      if (vistosRut.has(f.rut) || vistosEmail.has(f.email)) {
        resultados.push({
          ...base(),
          estado: 'omitido',
          mensaje: 'Omitido: RUT o correo repetido dentro del archivo',
        });
        continue;
      }
      // Las patentes repetidas dentro del archivo se saltan; el resto de la fila se carga.
      const patentes = parsearPatentes(f.vehiculos).filter(
        (p) => !vistasPatentes.has(p),
      );
      vistosRut.add(f.rut);
      vistosEmail.add(f.email);
      patentes.forEach((p) => vistasPatentes.add(p));

      // Una transacción por fila: si una falla se deshace solo esa y el resto continúa.
      const password = generarPasswordTemporal();
      try {
        const { casaNueva, vehiculos, patentesOmitidas } =
          await this.dataSource.transaction((em) =>
            this.crearFila(em, f, patentes, password, condominioId),
          );
        if (casaNueva) casasCreadas++;
        resultados.push({
          ...base(),
          estado: 'creado',
          mensaje:
            (casaNueva
              ? 'Casa y dueño creados'
              : 'Dueño creado en casa existente') +
            (vehiculos ? ` · ${vehiculos} vehículo(s) registrado(s)` : '') +
            (patentesOmitidas.length
              ? ` · patentes ya registradas, omitidas: ${patentesOmitidas.join(', ')}`
              : ''),
          vehiculos_creados: vehiculos,
          password,
        });
      } catch (error: any) {
        if (error instanceof FilaRepetida) {
          resultados.push({
            ...base(),
            estado: 'omitido',
            mensaje: error.message,
          });
        } else {
          resultados.push({ ...base(), mensaje: this.mensajeDeError(error) });
        }
      }
    }

    const creados = resultados.filter((r) => r.estado === 'creado').length;
    const omitidos = resultados.filter((r) => r.estado === 'omitido').length;
    return {
      total: resultados.length,
      creados,
      omitidos,
      con_error: resultados.length - creados - omitidos,
      casas_creadas: casasCreadas,
      resultados,
    };
  }

  /** Crea (o reutiliza) la casa, da de alta al dueño con acceso de locatario y registra sus vehículos. */
  private async crearFila(
    em: EntityManager,
    f: FilaExcel,
    patentes: string[],
    password: string,
    condominioId: number,
  ): Promise<{
    casaNueva: boolean;
    vehiculos: number;
    patentesOmitidas: string[];
  }> {
    // El correo y el RUT son únicos en toda la plataforma (una sola cuenta de acceso por persona).
    // Si la misma persona (RUT y correo iguales) ya es dueña en OTRO condominio, se reutiliza su
    // cuenta y solo se le agrega la membresía de este condominio.
    const existentes = await em.query(
      `SELECT id, nombre, rut, email, rol::text AS rol, activo FROM usuarios
        WHERE UPPER(rut) = UPPER($1) OR LOWER(email) = LOWER($2)`,
      [f.rut, f.email],
    );
    let cuentaExistente: {
      id: number;
      nombre: string;
      rut: string;
      email: string;
    } | null = null;
    if (existentes.length) {
      const u = existentes[0];
      const mismaPersona =
        existentes.length === 1 &&
        String(u.rut).toUpperCase() === String(f.rut).toUpperCase() &&
        String(u.email).toLowerCase() === String(f.email).toLowerCase() &&
        u.rol === RolUsuario.LOCATARIO &&
        u.activo;
      if (!mismaPersona) {
        throw new FilaRepetida(
          'Omitido: el RUT o el correo ya pertenecen a otra cuenta (con otros datos o de otro tipo)',
        );
      }
      const enEste = await em.query(
        `SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id = $2 AND activo = TRUE`,
        [u.id, condominioId],
      );
      if (enEste.length) {
        throw new FilaRepetida(
          'Omitido: el dueño ya está registrado en este condominio',
        );
      }
      cuentaExistente = u;
    }

    let casaNueva = false;
    const casas = await em.query(
      `SELECT id FROM casas WHERE condominio_id = $1 AND LOWER(TRIM(direccion)) = LOWER($2) LIMIT 1`,
      [condominioId, f.direccion],
    );
    let idCasa: number = casas[0]?.id;
    if (!idCasa) {
      const nueva = await em.query(
        `INSERT INTO casas (direccion, condominio_id) VALUES ($1, $2) RETURNING id`,
        [f.direccion, condominioId],
      );
      idCasa = nueva[0].id;
      casaNueva = true;
    }

    let usuario: { id: number; nombre: string; rut: string; email: string };
    if (cuentaExistente) {
      usuario = cuentaExistente;
      await em.query(
        `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
         VALUES ($1, $2, FALSE)
         ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET activo = TRUE`,
        [usuario.id, condominioId],
      );
    } else {
      const hash = await bcrypt.hash(password, 10);
      usuario = await em.save(
        em.create(Usuario, {
          nombre: f.nombre,
          rut: f.rut,
          email: f.email,
          password: hash,
          rol: RolUsuario.LOCATARIO,
        }),
      );
      // Mismo manejo de membresía que UsuariosService.create (hay un trigger transitorio hacia el condominio #1)
      await em.query(
        `DELETE FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id <> $2`,
        [usuario.id, condominioId],
      );
      await em.query(
        `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET es_principal = TRUE, activo = TRUE`,
        [usuario.id, condominioId],
      );
    }

    // Ficha de residente vinculada al usuario y a la casa
    await sincronizarFicha(em, 'locatario', usuario, condominioId, {
      yaTeniaRol: false,
      idCasa,
    });
    // Todo lo que entra por Excel es el dueño de la vivienda
    await em.query(
      `UPDATE residentes
          SET es_dueno = TRUE, telefono = COALESCE($3, telefono)
        WHERE id_usuario = $1 AND condominio_id = $2`,
      [usuario.id, condominioId, f.telefono || null],
    );

    // Vehículos de la casa, a nombre del dueño (las patentes que ya existen se saltan)
    const patentesOmitidas: string[] = [];
    let vehiculosCreados = 0;
    if (patentes.length) {
      const dueno = await em.query(
        `SELECT id FROM residentes WHERE id_usuario = $1 AND condominio_id = $2 LIMIT 1`,
        [usuario.id, condominioId],
      );
      const idResidente: number = dueno[0].id;
      for (const patente of patentes) {
        const yaExiste = await em.query(
          `SELECT 1 FROM vehiculos WHERE condominio_id = $1 AND UPPER(patente) = $2 LIMIT 1`,
          [condominioId, patente],
        );
        if (yaExiste.length) {
          patentesOmitidas.push(patente);
          continue;
        }
        await em.query(
          `INSERT INTO vehiculos (patente, tipo_vehiculo, id_casa, id_residente, condominio_id)
           VALUES ($1, 'auto', $2, $3, $4)`,
          [patente, idCasa, idResidente, condominioId],
        );
        vehiculosCreados++;
      }
    }
    return { casaNueva, vehiculos: vehiculosCreados, patentesOmitidas };
  }

  private mensajeDeError(error: any): string {
    if (error?.code === '23505')
      return 'Ya existe un registro con esos datos (RUT, correo o patente)';
    const msg = error?.response?.message ?? error?.message;
    if (Array.isArray(msg)) return msg.join('; ');
    if (error?.status && typeof msg === 'string') return msg;
    return 'Error interno al procesar la fila';
  }
}
