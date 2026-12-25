import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { aTexto, coincide, limpiarBusqueda } from './busqueda.util';
import { tipoUnidadDe, traducirUnidad } from '../../common/terminologia/unidad';
import { porteriasSiHayVarias } from '../registros-ingreso/porteria.util';

const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Evita la inyección de fórmulas al abrir el Excel: un texto escrito por un usuario que empiece
 * con "=", "@" o con "+"/"-" seguido de algo que no es un teléfono se marca como texto con una comilla.
 */
export function textoSeguro(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  const s = aTexto(valor);
  if (/^[=@]/.test(s) || /^[+-](?![\d\s()-]*$)/.test(s)) return `'${s}`;
  return s;
}

const COLUMNAS_CASAS_DUENOS: [string, string, number][] = [
  ['Nombre dueño', 'dueno', 28],
  ['RUT', 'rut', 14],
  ['Email', 'email', 30],
  ['Teléfono', 'telefono', 18],
  ['Dirección casa', 'direccion', 34],
  ['Vehículos registrados', 'patentes', 30],
];

const COLUMNAS_INGRESOS: [string, string, number][] = [
  ['N°', 'id', 8],
  ['Ingreso', 'ingreso', 18],
  ['Salida', 'salida', 18],
  ['Tipo de visita', 'tipo_visita', 14],
  ['Visitante', 'nombre', 28],
  ['RUT visitante', 'rut', 14],
  ['Patente', 'patente', 12],
  ['Tipo de vehículo', 'tipo_vehiculo', 16],
  ['Destino', 'lugar_destino', 24],
  ['Autorizado por', 'autorizado_por', 26],
  ['Con QR', 'con_qr', 8],
  ['Alerta delivery', 'alerta_delivery', 15],
  ['Guardia', 'guardia', 26],
  ['RUT guardia', 'guardia_rut', 14],
  ['Acompaña al N°', 'id_registro_principal', 14],
];

/** Con más de una portería en el condominio, el Excel indica en cuál se hizo cada ingreso. */
const COLUMNA_PORTERIA: [string, string, number] = ['Portería', 'porteria', 20];

const COLUMNAS_VEHICULOS: [string, string, number][] = [
  ['Dirección casa', 'direccion', 34],
  ['Patente', 'patente', 12],
  ['Tipo', 'tipo_vehiculo', 14],
  ['Marca', 'marca', 16],
  ['Modelo', 'modelo', 16],
  ['Color', 'color', 12],
  ['Propietario', 'propietario', 28],
  ['Relación con la casa', 'relacion', 20],
];

/**
 * Tabla plana lista para tablas dinámicas: una fila por persona (residente o familiar) y vehículo,
 * sin celdas combinadas ni filas de título. "Vehículo (1 = tiene)" se puede sumar sin duplicar.
 */
const COLUMNAS_PERSONAS_VEHICULOS: [string, string, number][] = [
  ['Tipo de persona', 'tipo_persona', 14],
  ['Nombre', 'nombre', 28],
  ['RUT', 'rut', 14],
  ['Correo', 'email', 30],
  ['Teléfono', 'telefono', 18],
  ['Parentesco', 'parentesco', 14],
  ['Residente titular', 'titular', 28],
  ['Dirección casa', 'direccion', 34],
  ['Es dueño', 'es_dueno', 10],
  ['Activo', 'activo', 9],
  ['Acceso a la app', 'acceso', 16],
  ['Fecha de registro', 'fecha_creacion', 18],
  ['Vehículos de la persona', 'total_persona', 14],
  ['Patente', 'patente', 12],
  ['Tipo de vehículo', 'tipo_vehiculo', 16],
  ['Marca', 'marca', 16],
  ['Modelo', 'modelo', 16],
  ['Color', 'color', 12],
  ['Vehículo (1 = tiene)', 'cuenta_vehiculo', 14],
];

const COLUMNAS_RESIDENTES_TOTALES: [string, string, number][] = [
  ['Nombre', 'nombre', 28],
  ['RUT', 'rut', 14],
  ['Correo', 'email', 30],
  ['Teléfono', 'telefono', 18],
  ['Dirección casa', 'direccion', 34],
  ['Es dueño', 'es_dueno', 10],
  ['Activo', 'activo', 9],
  ['Acceso a la app', 'acceso', 16],
  ['Fecha de registro', 'fecha_creacion', 18],
  ['Familiares', 'total_familiares', 12],
  ['Vehículos a su nombre', 'total_persona', 14],
  ['Patentes a su nombre', 'patentes', 30],
];

const COLUMNAS_FAMILIARES: [string, string, number][] = [
  ['Nombre', 'nombre', 28],
  ['RUT', 'rut', 14],
  ['Parentesco', 'parentesco', 14],
  ['Teléfono', 'telefono', 18],
  ['Correo', 'email', 30],
  ['Activo', 'activo', 9],
  ['Fecha de registro', 'fecha_creacion', 18],
  ['Residente titular', 'titular', 28],
  ['RUT titular', 'titular_rut', 14],
  ['Dirección casa', 'direccion', 34],
  ['Vehículos a su nombre', 'total_persona', 14],
  ['Patentes a su nombre', 'patentes', 30],
];

const COLUMNAS_VEHICULOS_TITULAR: [string, string, number][] = [
  ['Dirección casa', 'direccion', 34],
  ['Patente', 'patente', 12],
  ['Tipo', 'tipo_vehiculo', 14],
  ['Marca', 'marca', 16],
  ['Modelo', 'modelo', 16],
  ['Color', 'color', 12],
  ['Propietario', 'propietario', 28],
  ['Relación con la casa', 'relacion', 20],
  ['Residente titular', 'titular', 28],
];

const si = (v: unknown) => (v ? 'Sí' : 'No');

/** Agrega propietario y relación con la casa a una fila de la consulta de vehículos. */
function conPropietario(r: Record<string, any>) {
  return {
    ...r,
    propietario: r.residente ?? r.familiar ?? '',
    relacion: r.residente
      ? r.residente_es_dueno
        ? 'Dueño'
        : 'Residente'
      : r.familiar
        ? 'Familiar'
        : 'Sin asignar',
  };
}

function validarFecha(valor: string | undefined, nombre: string) {
  if (valor === undefined || valor === '') return undefined;
  if (!REGEX_FECHA.test(valor) || Number.isNaN(Date.parse(valor))) {
    throw new BadRequestException(
      `${nombre} inválida. Usa el formato AAAA-MM-DD.`,
    );
  }
  return valor;
}

@Injectable()
export class ReportesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Excel con todo lo del condominio del administrador:
   *  1. Casas y dueños (con sus vehículos),  2. Residentes,  3. Vehículos,
   *  4. Registros de ingreso de los guardias (filtrables por rango de fechas).
   * Todas las consultas filtran por condominio_id.
   */
  async generarExcel(
    condominioId: number,
    desde?: string,
    hasta?: string,
  ): Promise<Buffer> {
    const fDesde = validarFecha(desde, 'La fecha "desde"');
    const fHasta = validarFecha(hasta, 'La fecha "hasta"');
    if (fDesde && fHasta && fDesde > fHasta) {
      throw new BadRequestException(
        'La fecha "desde" no puede ser posterior a "hasta".',
      );
    }

    const [casasDuenos, residentes, vehiculos, ingresos] = await Promise.all([
      this.consultaCasasDuenos(condominioId),
      this.consultaResidentes(condominioId),
      this.consultaVehiculos(condominioId),
      this.consultaIngresos(condominioId, fDesde, fHasta),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();

    // La hoja de resumen va primera; se completa al final con los totales
    const info = wb.addWorksheet('Resumen');

    this.hoja(
      wb,
      'Casas y dueños',
      // Mismas columnas que la plantilla de carga: lo que se descarga se puede volver a subir.
      COLUMNAS_CASAS_DUENOS,
      casasDuenos,
    );

    this.hoja(
      wb,
      'Residentes',
      [
        ['Dirección casa', 'direccion', 34],
        ['Nombre', 'nombre', 28],
        ['RUT', 'rut', 14],
        ['Correo', 'email', 30],
        ['Teléfono', 'telefono', 18],
        ['Es dueño', 'es_dueno', 10],
        ['Activo', 'activo', 9],
        ['Acceso a la app', 'acceso', 16],
        ['Fecha de registro', 'fecha_creacion', 18],
      ],
      residentes.map((r) => ({
        ...r,
        es_dueno: si(r.es_dueno),
        activo: si(r.activo),
        acceso: si(r.id_usuario),
      })),
    );

    this.hoja(
      wb,
      'Vehículos',
      COLUMNAS_VEHICULOS,
      vehiculos.map(conPropietario),
    );

    // Residentes y familiares con sus vehículos (tablas planas para tablas dinámicas)
    const personas = await this.cargarPersonas(condominioId);
    this.agregarHojasPersonas(wb, personas, ['plana', 'familiares']);

    const ingresosHoja = await this.ingresosConPorteria(ingresos, condominioId);
    this.hoja(
      wb,
      'Registros de ingreso',
      ingresosHoja.columnas,
      ingresosHoja.filas.map((r) => ({
        ...r,
        con_qr: si(r.id_autorizacion_qr),
        alerta_delivery: si(r.alerta_delivery),
      })),
    );

    info.getColumn(1).width = 34;
    info.getColumn(2).width = 28;
    [
      ['Generado', new Date().toLocaleString('es-CL')],
      ['Casas con dueño (filas en "Casas y dueños")', casasDuenos.length],
      ['Residentes', residentes.length],
      [
        'Familiares',
        personas.filter((p) => p.tipo_persona === 'Familiar').length,
      ],
      ['Vehículos', vehiculos.length],
      [
        'Registros de ingreso',
        `${ingresos.length}${fDesde || fHasta ? ` (${fDesde ?? 'inicio'} a ${fHasta ?? 'hoy'})` : ' (todos)'}`,
      ],
    ].forEach((f) => info.addRow(f));
    info.getColumn(1).font = { bold: true };

    return this.finalizarExcel(wb, condominioId);
  }

  /**
   * Excel solo con "Casas y dueños": mismas columnas que la plantilla de carga (se puede volver a subir).
   * Con `q` baja únicamente las casas que coinciden con la búsqueda (dirección, residentes o vehículos).
   */
  async generarExcelCasas(condominioId: number, q?: string): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const filas = (await this.consultaCasasDuenos(condominioId)).filter(
      (f: Record<string, any>) =>
        coincide(texto, [
          f.direccion,
          f.dueno,
          f.rut,
          f.email,
          f.telefono,
          f.patentes,
          f.residentes_texto,
          f.vehiculos_texto,
        ]),
    );
    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    this.hoja(wb, 'Casas y dueños', COLUMNAS_CASAS_DUENOS, filas);
    return this.finalizarExcel(wb, condominioId);
  }

  /**
   * Excel de residentes según la búsqueda (nombre, RUT, casa/dirección, familiares o vehículos).
   * Incluye a los residentes que coinciden, sus familiares y los vehículos de unos y otros.
   * Hojas: Personas y vehículos (tabla plana para tablas dinámicas), Residentes, Familiares,
   * Vehículos y Resumen (totales).
   */
  async generarExcelResidentes(
    condominioId: number,
    q?: string,
  ): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const todas = await this.cargarPersonas(condominioId);
    const personas = this.filtrarPersonas(todas, texto);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    this.agregarHojasPersonas(wb, personas, [
      'plana',
      'residentes',
      'familiares',
      'vehiculos',
    ]);

    const vehiculos = personas.flatMap((p) => p.vehiculos);
    const info = wb.addWorksheet('Resumen');
    this.llenarResumen(info, [
      ['Generado', new Date().toLocaleString('es-CL')],
      ['Búsqueda', texto || '(sin filtro: todos)'],
      [
        'Residentes en el archivo',
        personas.filter((p) => p.tipo_persona === 'Residente').length,
      ],
      [
        'Familiares en el archivo',
        personas.filter((p) => p.tipo_persona === 'Familiar').length,
      ],
      ['Total de vehículos', vehiculos.length],
      ...this.totalesPorTipo(vehiculos),
    ]);
    return this.finalizarExcel(wb, condominioId);
  }

  /** Residentes y familiares del condominio, cada uno con sus propios vehículos. */
  private async cargarPersonas(condominioId: number) {
    const [residentes, familiares, vehiculosBd] = await Promise.all([
      this.consultaResidentes(condominioId),
      this.consultaFamiliares(condominioId),
      this.consultaVehiculos(condominioId),
    ]);
    const vehiculos = vehiculosBd.map(conPropietario);
    const deResidente = (id: number) =>
      vehiculos.filter((v) => v.id_residente === id && !v.id_familiar);
    const deFamiliar = (id: number) =>
      vehiculos.filter((v) => v.id_familiar === id);

    const personas: Record<string, any>[] = [];
    for (const r of residentes) {
      personas.push({
        ...r,
        tipo_persona: 'Residente',
        clave: `r${r.id}`,
        id_titular: r.id,
        titular: r.nombre,
        es_dueno: si(r.es_dueno),
        activo: si(r.activo),
        acceso: si(r.id_usuario),
        vehiculos: deResidente(r.id).map((v) => ({ ...v, titular: r.nombre })),
      });
    }
    for (const f of familiares) {
      personas.push({
        ...f,
        tipo_persona: 'Familiar',
        clave: `f${f.id}`,
        es_dueno: '',
        activo: si(f.activo),
        acceso: '',
        vehiculos: deFamiliar(f.id).map((v) => ({ ...v, titular: f.titular })),
      });
    }
    for (const p of personas) p.total_persona = p.vehiculos.length;
    for (const p of personas) {
      p.total_familiares =
        p.tipo_persona === 'Residente'
          ? personas.filter(
              (x) => x.tipo_persona === 'Familiar' && x.id_titular === p.id,
            ).length
          : '';
    }
    return personas;
  }

  /** Aplica la búsqueda: coincidencias directas + el titular de cada familiar y los familiares de cada titular. */
  private filtrarPersonas(personas: Record<string, any>[], texto: string) {
    if (!texto) return personas;
    const campos = (p: Record<string, any>) => [
      p.nombre,
      p.rut,
      p.email,
      p.telefono,
      p.parentesco,
      p.titular,
      p.direccion,
      ...p.vehiculos.map((v: Record<string, any>) =>
        [v.patente, v.tipo_vehiculo, v.marca, v.modelo, v.color].join(' '),
      ),
    ];
    const titulares = new Set<number>();
    for (const p of personas) {
      if (coincide(texto, campos(p))) titulares.add(p.id_titular);
    }
    return personas.filter((p) => titulares.has(p.id_titular));
  }

  /** Agrega al libro las hojas pedidas: tablas planas, un registro por fila. */
  private agregarHojasPersonas(
    wb: ExcelJS.Workbook,
    personas: Record<string, any>[],
    hojas: ('plana' | 'residentes' | 'familiares' | 'vehiculos')[],
  ) {
    const patentes = (p: Record<string, any>) =>
      p.vehiculos.map((v: Record<string, any>) => v.patente).join(', ');

    if (hojas.includes('plana')) {
      this.hoja(
        wb,
        'Personas y vehículos',
        COLUMNAS_PERSONAS_VEHICULOS,
        personas.flatMap((p) =>
          p.vehiculos.length
            ? p.vehiculos.map((v: Record<string, any>) => ({
                ...p,
                patente: v.patente,
                tipo_vehiculo: v.tipo_vehiculo,
                marca: v.marca,
                modelo: v.modelo,
                color: v.color,
                cuenta_vehiculo: 1,
              }))
            : [{ ...p, cuenta_vehiculo: 0 }],
        ),
      );
    }
    if (hojas.includes('residentes')) {
      this.hoja(
        wb,
        'Residentes',
        COLUMNAS_RESIDENTES_TOTALES,
        personas
          .filter((p) => p.tipo_persona === 'Residente')
          .map((p) => ({ ...p, patentes: patentes(p) })),
      );
    }
    if (hojas.includes('familiares')) {
      this.hoja(
        wb,
        'Familiares',
        COLUMNAS_FAMILIARES,
        personas
          .filter((p) => p.tipo_persona === 'Familiar')
          .map((p) => ({ ...p, patentes: patentes(p) })),
      );
    }
    if (hojas.includes('vehiculos')) {
      this.hoja(
        wb,
        'Vehículos',
        COLUMNAS_VEHICULOS_TITULAR,
        personas.flatMap((p) =>
          p.vehiculos.map((v: Record<string, any>) => ({
            ...v,
            direccion: p.direccion,
          })),
        ),
      );
    }
  }

  /** Excel de vehículos según la búsqueda (patente, marca, modelo, color, propietario o casa/dirección). */
  async generarExcelVehiculos(
    condominioId: number,
    q?: string,
  ): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const filas = (await this.consultaVehiculos(condominioId))
      .map(conPropietario)
      .filter((v) =>
        coincide(texto, [
          v.direccion,
          v.patente,
          v.tipo_vehiculo,
          v.marca,
          v.modelo,
          v.color,
          v.propietario,
          v.relacion,
        ]),
      );

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    const info = wb.addWorksheet('Resumen');
    this.hoja(wb, 'Vehículos', COLUMNAS_VEHICULOS, filas);
    this.llenarResumen(info, [
      ['Generado', new Date().toLocaleString('es-CL')],
      ['Búsqueda', texto || '(sin filtro: todos los vehículos)'],
      ['Total de vehículos', filas.length],
      ...this.totalesPorTipo(filas),
    ]);
    return this.finalizarExcel(wb, condominioId);
  }

  /** Excel de los registros de ingreso de los guardias según la búsqueda (visitante, RUT, patente, destino, guardia…). */
  async generarExcelVisitas(
    condominioId: number,
    q?: string,
    desde?: string,
    hasta?: string,
  ): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const fDesde = validarFecha(desde, 'La fecha "desde"');
    const fHasta = validarFecha(hasta, 'La fecha "hasta"');
    if (fDesde && fHasta && fDesde > fHasta) {
      throw new BadRequestException(
        'La fecha "desde" no puede ser posterior a "hasta".',
      );
    }
    const filas = (
      await this.consultaIngresos(condominioId, fDesde, fHasta)
    ).filter((r: Record<string, any>) =>
      coincide(texto, [
        r.nombre,
        r.rut,
        r.patente,
        r.tipo_vehiculo,
        r.tipo_visita,
        r.lugar_destino,
        r.autorizado_por,
        r.guardia,
      ]),
    );

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    const info = wb.addWorksheet('Resumen');
    const hojaIngresos = await this.ingresosConPorteria(filas, condominioId);
    this.hoja(
      wb,
      'Registros de ingreso',
      hojaIngresos.columnas,
      hojaIngresos.filas.map((r) => ({
        ...r,
        con_qr: si(r.id_autorizacion_qr),
        alerta_delivery: si(r.alerta_delivery),
      })),
    );
    this.llenarResumen(info, [
      ['Generado', new Date().toLocaleString('es-CL')],
      ['Búsqueda', texto || '(sin filtro)'],
      [
        'Fechas',
        fDesde || fHasta
          ? `${fDesde ?? 'inicio'} a ${fHasta ?? 'hoy'}`
          : 'todas',
      ],
      ['Registros en el archivo', filas.length],
    ]);
    return this.finalizarExcel(wb, condominioId);
  }

  /** Excel de turnos de los guardias según la búsqueda (guardia u observaciones) y un día opcional. */
  async generarExcelTurnos(
    condominioId: number,
    q?: string,
    fecha?: string,
  ): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const dia = validarFecha(fecha, 'La fecha');
    const params: (number | string)[] = [condominioId];
    let filtro = '';
    if (dia) {
      params.push(dia);
      filtro = ` AND to_char(t.fecha_hora_inicio, 'YYYY-MM-DD') = $${params.length}`;
    }
    const filas = (
      await this.dataSource.query(
        `SELECT t.id, g.nombre AS guardia, g.rut AS guardia_rut,
                to_char(t.fecha_hora_inicio, 'YYYY-MM-DD HH24:MI') AS inicio,
                to_char(t.fecha_hora_termino, 'YYYY-MM-DD HH24:MI') AS termino,
                t.observacion_inicio, t.observacion_termino,
                (SELECT string_agg(
                          to_char(o.fecha_hora, 'HH24:MI') || ' ' || o.observacion,
                          chr(10) ORDER BY o.fecha_hora, o.id)
                   FROM turnos_observaciones o
                  WHERE o.id_turno = t.id AND o.condominio_id = t.condominio_id
                ) AS observaciones
           FROM turnos t
           LEFT JOIN guardias g ON g.id = t.id_guardia AND g.condominio_id = t.condominio_id
          WHERE t.condominio_id = $1${filtro}
          ORDER BY t.fecha_hora_inicio DESC`,
        params,
      )
    ).filter((r: Record<string, any>) =>
      coincide(texto, [
        r.guardia,
        r.observacion_inicio,
        r.observacion_termino,
        r.observaciones,
      ]),
    );

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    this.hoja(
      wb,
      'Turnos',
      [
        ['N°', 'id', 8],
        ['Guardia', 'guardia', 28],
        ['RUT guardia', 'guardia_rut', 14],
        ['Inicio', 'inicio', 18],
        ['Término', 'termino', 18],
        ['Observación de inicio', 'observacion_inicio', 44],
        ['Observaciones durante el turno', 'observaciones', 50],
        ['Observación de término', 'observacion_termino', 44],
      ],
      filas,
    );
    return this.finalizarExcel(wb, condominioId);
  }

  /** Excel de rondas de los guardias según la búsqueda (guardia u observación) y un día opcional. */
  async generarExcelRondas(
    condominioId: number,
    q?: string,
    fecha?: string,
  ): Promise<Buffer> {
    const texto = limpiarBusqueda(q);
    const dia = validarFecha(fecha, 'La fecha');
    const params: (number | string)[] = [condominioId];
    let filtro = '';
    if (dia) {
      params.push(dia);
      filtro = ` AND to_char(r.fecha_hora_inicio, 'YYYY-MM-DD') = $${params.length}`;
    }
    const filas = (
      await this.dataSource.query(
        `SELECT r.id, g.nombre AS guardia, g.rut AS guardia_rut,
                to_char(r.fecha_hora_inicio, 'YYYY-MM-DD HH24:MI') AS inicio,
                to_char(r.fecha_hora_termino, 'YYYY-MM-DD HH24:MI') AS termino,
                r.observacion_ronda
           FROM rondas r
           LEFT JOIN turnos t ON t.id = r.id_turno AND t.condominio_id = r.condominio_id
           LEFT JOIN guardias g ON g.id = COALESCE(r.id_guardia, t.id_guardia) AND g.condominio_id = r.condominio_id
          WHERE r.condominio_id = $1${filtro}
          ORDER BY r.fecha_hora_inicio DESC`,
        params,
      )
    ).filter((r: Record<string, any>) =>
      coincide(texto, [r.guardia, r.observacion_ronda]),
    );

    const wb = new ExcelJS.Workbook();
    wb.creator = 'REGISTERIA';
    wb.created = new Date();
    this.hoja(
      wb,
      'Rondas',
      [
        ['N°', 'id', 8],
        ['Guardia', 'guardia', 28],
        ['RUT guardia', 'guardia_rut', 14],
        ['Inicio', 'inicio', 18],
        ['Término', 'termino', 18],
        ['Observación', 'observacion_ronda', 60],
      ],
      filas,
    );
    return this.finalizarExcel(wb, condominioId);
  }

  /** Cuenta vehículos por tipo para la hoja de resumen. */
  private totalesPorTipo(
    vehiculos: Record<string, any>[],
  ): [string, string | number][] {
    const cuenta = new Map<string, number>();
    for (const v of vehiculos) {
      const tipo = String(v.tipo_vehiculo || 'Sin tipo');
      cuenta.set(tipo, (cuenta.get(tipo) ?? 0) + 1);
    }
    return [...cuenta.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([tipo, n]) => [`  Vehículos tipo "${tipo}"`, n]);
  }

  private llenarResumen(
    ws: ExcelJS.Worksheet,
    filas: [string, string | number][],
  ) {
    ws.getColumn(1).width = 40;
    ws.getColumn(2).width = 40;
    for (const [k, v] of filas)
      ws.addRow([k, typeof v === 'number' ? v : textoSeguro(v)]);
    ws.getColumn(1).font = { bold: true };
  }

  /**
   * Escribe el libro con los nombres de hojas, encabezados y etiquetas del resumen usando el nombre
   * que eligió el condominio (departamentos, destinos…). Los datos de las filas no se tocan.
   */
  private async finalizarExcel(
    wb: ExcelJS.Workbook,
    condominioId: number,
  ): Promise<Buffer> {
    const tipo = await tipoUnidadDe(this.dataSource, condominioId);
    if (tipo && tipo !== 'casas') {
      for (const ws of wb.worksheets) {
        const esResumen = ws.name === 'Resumen';
        if (esResumen) {
          ws.eachRow((row) => {
            const c = row.getCell(1);
            if (typeof c.value === 'string')
              c.value = traducirUnidad(c.value, tipo);
          });
        } else {
          // En una empresa el tipo "delivery" se muestra como "encomienda" (antes de traducir encabezados).
          if (tipo === 'empresa') {
            ws.getRow(1).eachCell((encabezado, col) => {
              if (encabezado.value !== 'Tipo de visita') return;
              ws.getColumn(col).eachCell((c, fila) => {
                if (fila > 1 && c.value === 'delivery') c.value = 'encomienda';
              });
            });
          }
          ws.getRow(1).eachCell((c) => {
            if (typeof c.value === 'string')
              c.value = traducirUnidad(c.value, tipo);
          });
        }
        ws.name = traducirUnidad(ws.name, tipo).slice(0, 31);
      }
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private hoja(
    wb: ExcelJS.Workbook,
    nombre: string,
    columnas: [string, string, number][],
    filas: Record<string, any>[],
  ) {
    const ws = wb.addWorksheet(nombre);
    ws.columns = columnas.map(([header, key, width]) => ({
      header,
      key,
      width,
    }));
    const cabecera = ws.getRow(1);
    cabecera.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cabecera.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF001B87' },
    };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const f of filas) {
      const fila: Record<string, string | number> = {};
      for (const [, key] of columnas) {
        const v = f[key];
        fila[key] = typeof v === 'number' ? v : textoSeguro(v);
      }
      ws.addRow(fila);
    }
    if (columnas.length) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: columnas.length },
      };
    }
  }

  /** Una fila por casa y dueño (una casa sin dueño aparece con esas columnas vacías). */
  private consultaCasasDuenos(condominioId: number) {
    return this.dataSource.query(
      `SELECT c.direccion,
              d.nombre AS dueno, d.rut, d.email, d.telefono,
              (SELECT COALESCE(string_agg(v.patente, ', ' ORDER BY v.patente), '') FROM vehiculos v
                WHERE v.id_casa = c.id AND v.condominio_id = c.condominio_id) AS patentes,
              -- solo para la búsqueda (no se escriben en el Excel)
              (SELECT COALESCE(string_agg(CONCAT_WS(' ', v.tipo_vehiculo, v.marca, v.modelo, v.color), ' '), '') FROM vehiculos v
                WHERE v.id_casa = c.id AND v.condominio_id = c.condominio_id) AS vehiculos_texto,
              (SELECT COALESCE(string_agg(CONCAT_WS(' ', r2.nombre, r2.rut), ' '), '') FROM residentes r2
                WHERE r2.id_casa = c.id AND r2.condominio_id = c.condominio_id) AS residentes_texto
         FROM casas c
         LEFT JOIN residentes d
                ON d.id_casa = c.id AND d.condominio_id = c.condominio_id AND d.es_dueno = TRUE
        WHERE c.condominio_id = $1
        ORDER BY c.direccion, d.nombre`,
      [condominioId],
    );
  }

  private consultaResidentes(condominioId: number) {
    return this.dataSource.query(
      `SELECT r.id, r.id_casa, c.direccion, r.nombre, r.rut, r.email, r.telefono, r.es_dueno, r.activo,
              r.id_usuario, to_char(r.fecha_creacion, 'YYYY-MM-DD HH24:MI') AS fecha_creacion
         FROM residentes r
         LEFT JOIN casas c ON c.id = r.id_casa AND c.condominio_id = r.condominio_id
        WHERE r.condominio_id = $1
        ORDER BY c.direccion, r.es_dueno DESC, r.nombre`,
      [condominioId],
    );
  }

  private consultaFamiliares(condominioId: number) {
    return this.dataSource.query(
      `SELECT f.id, f.nombre, f.rut, f.parentesco, f.telefono, f.email, f.activo,
              to_char(f.fecha_creacion, 'YYYY-MM-DD HH24:MI') AS fecha_creacion,
              f.id_residente AS id_titular, r.nombre AS titular, r.rut AS titular_rut,
              r.id_casa, c.direccion
         FROM familiares f
         JOIN residentes r ON r.id = f.id_residente AND r.condominio_id = f.condominio_id
         LEFT JOIN casas c ON c.id = r.id_casa AND c.condominio_id = r.condominio_id
        WHERE f.condominio_id = $1
        ORDER BY c.direccion, r.nombre, f.nombre`,
      [condominioId],
    );
  }

  private consultaVehiculos(condominioId: number) {
    return this.dataSource.query(
      `SELECT v.id_casa, v.id_residente, v.id_familiar, c.direccion, v.patente, v.tipo_vehiculo, v.marca, v.modelo, v.color,
              r.nombre AS residente, r.es_dueno AS residente_es_dueno, f.nombre AS familiar
         FROM vehiculos v
         JOIN casas c ON c.id = v.id_casa AND c.condominio_id = v.condominio_id
         LEFT JOIN residentes r ON r.id = v.id_residente AND r.condominio_id = v.condominio_id
         LEFT JOIN familiares f ON f.id = v.id_familiar AND f.condominio_id = v.condominio_id
        WHERE v.condominio_id = $1
        ORDER BY c.direccion, v.patente`,
      [condominioId],
    );
  }

  /**
   * Con más de una portería en el condominio agrega a cada ingreso el nombre de la portería y la
   * columna correspondiente; con una sola, el Excel queda como siempre.
   */
  private async ingresosConPorteria(
    filas: Record<string, any>[],
    condominioId: number,
  ): Promise<{
    filas: Record<string, any>[];
    columnas: [string, string, number][];
  }> {
    const porterias = await porteriasSiHayVarias(this.dataSource, condominioId);
    if (!porterias) return { filas, columnas: COLUMNAS_INGRESOS };
    const columnas = [...COLUMNAS_INGRESOS];
    const posGuardia = columnas.findIndex(([, clave]) => clave === 'guardia');
    columnas.splice(
      posGuardia < 0 ? columnas.length : posGuardia,
      0,
      COLUMNA_PORTERIA,
    );
    return {
      filas: filas.map((r) => ({
        ...r,
        porteria: porterias.get(Number(r.id_porteria)) ?? '',
      })),
      columnas,
    };
  }

  private consultaIngresos(
    condominioId: number,
    desde?: string,
    hasta?: string,
  ) {
    const params: (number | string)[] = [condominioId];
    let filtro = '';
    if (desde) {
      params.push(desde);
      filtro += ` AND ri.fecha_hora_ingreso >= $${params.length}::date`;
    }
    if (hasta) {
      params.push(hasta);
      // "hasta" es inclusivo: hasta el final de ese día
      filtro += ` AND ri.fecha_hora_ingreso < ($${params.length}::date + INTERVAL '1 day')`;
    }
    return this.dataSource.query(
      `SELECT ri.id,
              to_char(ri.fecha_hora_ingreso, 'YYYY-MM-DD HH24:MI') AS ingreso,
              to_char(ri.fecha_hora_salida, 'YYYY-MM-DD HH24:MI') AS salida,
              ri.tipo_visita, ri.nombre, ri.rut, ri.patente, ri.tipo_vehiculo,
              ri.lugar_destino, ri.autorizado_por, ri.id_autorizacion_qr, ri.alerta_delivery,
              ri.id_registro_principal, ri.id_porteria,
              g.nombre AS guardia, g.rut AS guardia_rut
         FROM registros_ingreso ri
         LEFT JOIN guardias g ON g.id = ri.id_guardia AND g.condominio_id = ri.condominio_id
        WHERE ri.condominio_id = $1${filtro}
        ORDER BY ri.fecha_hora_ingreso DESC`,
      params,
    );
  }
}
