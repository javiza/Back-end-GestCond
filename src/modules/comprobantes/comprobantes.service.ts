import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { desdeTotal } from '../../common/iva';
import { MailService } from '../comunicaciones/mail.service';
import { CrearComprobanteDto, DatosFacturacionDto } from './comprobantes.dto';

const NOMBRE: Record<string, string> = {
  BOLETA: 'Boleta electrónica',
  FACTURA: 'Factura electrónica',
  NOTA_CREDITO: 'Nota de crédito electrónica',
};

const COLUMNAS = `id, cliente_id, tipo, folio::int8::text AS folio, monto, rut, razon_social,
  email, estado, error, intentos, creado_en, enviado_en`;

@Injectable()
export class ComprobantesService {
  private readonly logger = new Logger(ComprobantesService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly mail: MailService,
  ) {}

  async datos(condominioId: number) {
    const [fila] = await this.ds.query(
      `SELECT tipo_documento, rut, razon_social, giro, direccion, comuna, email
         FROM datos_facturacion WHERE condominio_id = $1`,
      [condominioId],
    );
    return fila ?? null;
  }

  async guardarDatos(condominioId: number, d: DatosFacturacionDto) {
    await this.ds.query(
      `INSERT INTO datos_facturacion (condominio_id, rut, razon_social, giro, direccion, comuna, email, tipo_documento)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (condominio_id) DO UPDATE SET rut = $2, razon_social = $3, giro = $4,
         direccion = $5, comuna = $6, email = $7, tipo_documento = $8, actualizado_en = now()`,
      [
        condominioId,
        d.rut,
        d.razon_social.trim(),
        d.giro?.trim() ?? '',
        d.direccion?.trim() ?? '',
        d.comuna?.trim() ?? '',
        d.email.trim(),
        d.tipo_documento ?? 'BOLETA',
      ],
    );
    return this.datos(condominioId);
  }

  listar(clienteId?: number) {
    return this.ds.query(
      `SELECT ${COLUMNAS} FROM comprobantes
        WHERE ($1::int IS NULL OR cliente_id = $1) ORDER BY id DESC LIMIT 100`,
      [clienteId ?? null],
    );
  }

  async crear(dto: CrearComprobanteDto, archivo?: Buffer) {
    // Se revisa el contenido, no solo el nombre ni el tipo que declara el navegador
    if (!archivo?.length || archivo.subarray(0, 5).toString() !== '%PDF-') {
      throw new BadRequestException('Adjunta el documento en formato PDF.');
    }
    const datos = await this.datos(dto.cliente_id);
    if (!datos) {
      throw new BadRequestException(
        'La comunidad no tiene datos de facturación. Complétalos antes de enviar.',
      );
    }
    if (
      dto.tipo === 'FACTURA' &&
      !(datos.giro && datos.direccion && datos.comuna)
    ) {
      throw new BadRequestException(
        'Para factura faltan giro, dirección o comuna en los datos de la comunidad.',
      );
    }
    const filas = await this.ds.query(
      `INSERT INTO comprobantes (cliente_id, tipo, folio, monto, rut, razon_social, email, archivo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (tipo, folio) DO NOTHING RETURNING id`,
      [
        dto.cliente_id,
        dto.tipo,
        dto.folio,
        dto.monto,
        datos.rut,
        datos.razon_social,
        datos.email,
        archivo,
      ],
    );
    if (!filas.length) {
      throw new ConflictException(
        'Ya existe un documento con ese tipo y folio. Usa «Reenviar» en la lista.',
      );
    }
    return this.enviar(filas[0].id);
  }

  /** Envía (o reenvía) el documento. El resultado queda guardado, también si falla. */
  async enviar(id: number) {
    // Reserva atómica: dos clics no envían dos veces. Una reserva vieja (servidor reiniciado) se libera.
    const r = await this.ds.query(
      `UPDATE comprobantes c SET estado = 'ENVIANDO', intentos = intentos + 1, intento_en = now(),
              email = COALESCE((SELECT email FROM datos_facturacion d WHERE d.condominio_id = c.cliente_id), c.email)
        WHERE id = $1 AND (estado <> 'ENVIANDO' OR intento_en < now() - interval '2 minutes')
        RETURNING tipo, folio::text AS folio, monto, razon_social, email, archivo`,
      [id],
    );
    const doc = Array.isArray(r?.[0]) ? r[0][0] : r?.[0];
    if (!doc) {
      const [existe] = await this.ds.query(
        `SELECT 1 FROM comprobantes WHERE id = $1`,
        [id],
      );
      if (!existe) throw new NotFoundException('El documento no existe.');
      throw new ConflictException('Este documento ya se está enviando.');
    }

    const nombre = `${NOMBRE[doc.tipo]} N° ${doc.folio}`;
    const m = desdeTotal(Number(doc.monto));
    const pesos = (v: number) => `$${v.toLocaleString('es-CL')}`;
    let error: string | null = null;
    try {
      const res = await this.mail.enviarPlataforma({
        para: doc.email,
        asunto: `REGISTERIA: ${nombre}`,
        texto: [
          `Hola ${doc.razon_social}:`,
          '',
          `Adjuntamos la ${nombre}.`,
          '',
          `Neto: ${pesos(m.neto)}`,
          `IVA (19%): ${pesos(m.iva)}`,
          `Total: ${pesos(m.total)}`,
          '',
          'Gracias por usar REGISTERIA.',
        ].join('\n'),
        adjuntos: [
          {
            nombre: `${doc.tipo.toLowerCase()}-${doc.folio}.pdf`,
            contenido: doc.archivo,
          },
        ],
      });
      if (!res.ok) error = res.error ?? 'No se pudo enviar el correo.';
    } catch (e) {
      error = (e as Error).message || 'No se pudo enviar el correo.';
    }
    if (error) this.logger.warn(`Comprobante ${id} no enviado: ${error}`);

    const [fila] = await this.ds.query(
      `WITH u AS (
         UPDATE comprobantes SET estado = $2::varchar, error = $3::varchar,
                enviado_en = CASE WHEN $3::varchar IS NULL THEN now() ELSE enviado_en END
          WHERE id = $1 RETURNING *)
       SELECT ${COLUMNAS} FROM u`,
      [id, error ? 'FALLIDO' : 'ENVIADO', error?.slice(0, 400) ?? null],
    );
    return fila;
  }

  /** clienteId limita la descarga al dueño del documento. */
  async pdf(id: number, clienteId?: number) {
    const [doc] = await this.ds.query(
      `SELECT tipo, folio::text AS folio, archivo FROM comprobantes
        WHERE id = $1 AND ($2::int IS NULL OR cliente_id = $2)`,
      [id, clienteId ?? null],
    );
    if (!doc) throw new NotFoundException('El documento no existe.');
    return {
      nombre: `${doc.tipo.toLowerCase()}-${doc.folio}.pdf`,
      archivo: doc.archivo as Buffer,
    };
  }
}
