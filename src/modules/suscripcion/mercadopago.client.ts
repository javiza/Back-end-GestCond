import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';

export class MpError extends Error {
  constructor(
    message: string,
    readonly http?: number,
  ) {
    super(message);
  }
}

export interface MpSuscripcion {
  id: string;
  status: 'pending' | 'authorized' | 'paused' | 'cancelled' | string;
  init_point?: string;
}

/** Cobro mensual que Mercado Pago genera dentro de una suscripción. */
export interface MpFactura {
  id: number | string;
  preapproval_id: string;
  transaction_amount: number | string;
  debit_date?: string;
  date_created?: string;
  payment?: { id?: number | string; status?: string };
}

@Injectable()
export class MercadoPagoClient {
  get configurado(): boolean {
    return !!process.env.MP_ACCESS_TOKEN?.trim();
  }

  private async api<T>(
    metodo: string,
    ruta: string,
    body?: unknown,
  ): Promise<T> {
    const base = process.env.MP_BASE_URL || 'https://api.mercadopago.com';
    let res: Response;
    try {
      res = await fetch(base + ruta, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN?.trim()}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new MpError(`Sin respuesta: ${(e as Error).message}`);
    }
    const texto = await res.text();
    let json: any;
    try {
      json = JSON.parse(texto);
    } catch {
      throw new MpError(`Respuesta inválida (HTTP ${res.status})`, res.status);
    }
    if (!res.ok) {
      throw new MpError(json?.message || `HTTP ${res.status}`, res.status);
    }
    return json as T;
  }

  crearSuscripcion(p: {
    referencia: string;
    motivo: string;
    email: string;
    monto: number;
    inicio?: Date;
    retorno: string;
  }) {
    return this.api<MpSuscripcion>('POST', '/preapproval', {
      reason: p.motivo,
      external_reference: p.referencia,
      payer_email: p.email,
      back_url: p.retorno,
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: p.monto,
        currency_id: 'CLP',
        ...(p.inicio ? { start_date: p.inicio.toISOString() } : {}),
      },
    });
  }

  obtener(id: string) {
    return this.api<MpSuscripcion>(
      'GET',
      `/preapproval/${encodeURIComponent(id)}`,
    );
  }

  async cancelar(id: string): Promise<void> {
    const actual = await this.obtener(id);
    if (actual.status === 'cancelled') return;
    await this.api('PUT', `/preapproval/${encodeURIComponent(id)}`, {
      status: 'cancelled',
    });
  }

  async facturas(preapprovalId: string): Promise<MpFactura[]> {
    const todas: MpFactura[] = [];
    for (let offset = 0; offset < 500; offset += 50) {
      const r = await this.api<{ results?: MpFactura[] }>(
        'GET',
        `/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}&offset=${offset}&limit=50`,
      );
      todas.push(...(r.results ?? []));
      if ((r.results?.length ?? 0) < 50) break;
    }
    return todas;
  }

  factura(id: string) {
    return this.api<MpFactura>(
      'GET',
      `/authorized_payments/${encodeURIComponent(id)}`,
    );
  }

  /** Firma `x-signature` de las notificaciones (clave secreta del panel de Webhooks). */
  firmaValida(
    firma: string | undefined,
    requestId: string | undefined,
    dataId: string,
  ): boolean {
    const secreto = process.env.MP_WEBHOOK_SECRET?.trim();
    if (!secreto) return true; // sin clave: igual solo se confía en lo que responde la API
    const partes = new Map(
      (firma ?? '')
        .split(',')
        .map((x) => x.trim().split('=') as [string, string]),
    );
    const ts = partes.get('ts');
    const v1 = partes.get('v1');
    if (!ts || !v1) return false;
    let manifiesto = `id:${dataId.toLowerCase()};`;
    if (requestId) manifiesto += `request-id:${requestId};`;
    manifiesto += `ts:${ts};`;
    const esperado = createHmac('sha256', secreto)
      .update(manifiesto)
      .digest('hex');
    return (
      v1.length === esperado.length &&
      timingSafeEqual(Buffer.from(v1), Buffer.from(esperado))
    );
  }
}
