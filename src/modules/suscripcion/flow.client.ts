import { createHmac } from 'crypto';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export class FlowError extends Error {
  constructor(
    message: string,
    readonly codigo?: string | number,
    readonly http?: number,
  ) {
    super(message);
  }
}

/** Resultado de payment/getStatus y customer/charge. status: 1 pagada, 2 rechazada, 3 pendiente, 4 anulada. */
export interface FlowPago {
  flowOrder: number;
  commerceOrder: string;
  status: number;
  amount: number;
}

export interface FlowRegistro {
  status: string; // "1" = tarjeta registrada
  customerId: string;
  creditCardType?: string;
  last4CardDigits?: string;
}

/** Firma de Flow: parámetros ordenados por nombre, concatenados nombre+valor, HMAC-SHA256 con la secretKey. */
export function firmarFlow(
  params: Record<string, string | number>,
  secretKey: string,
): string {
  const aFirmar = Object.keys(params)
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('');
  return createHmac('sha256', secretKey).update(aFirmar).digest('hex');
}

/**
 * Cliente mínimo de la API REST de Flow (https://developers.flow.cl/api).
 * Solo usa: customer/create, customer/register, customer/getRegisterStatus, customer/charge,
 * payment/getStatusByCommerceId. Los datos de la tarjeta se ingresan en el sitio de Flow.
 */
@Injectable()
export class FlowClient {
  private readonly logger = new Logger(FlowClient.name);

  get configurado(): boolean {
    return !!(process.env.FLOW_API_KEY && process.env.FLOW_SECRET_KEY);
  }

  private get base(): string {
    return (process.env.FLOW_BASE_URL || 'https://sandbox.flow.cl/api').replace(
      /\/+$/,
      '',
    );
  }

  private async llamar<T>(
    metodo: 'GET' | 'POST',
    ruta: string,
    params: Record<string, string | number>,
  ): Promise<T> {
    if (!this.configurado) {
      throw new ServiceUnavailableException(
        'La pasarela de pagos no está configurada.',
      );
    }
    const conClave: Record<string, string | number> = {
      apiKey: process.env.FLOW_API_KEY as string,
      ...params,
    };
    const s = firmarFlow(conClave, process.env.FLOW_SECRET_KEY as string);
    const qs = new URLSearchParams(
      Object.entries({ ...conClave, s }).map(([k, v]) => [k, String(v)]),
    );
    const url = `${this.base}${ruta}`;
    let res: Response;
    try {
      res =
        metodo === 'GET'
          ? await fetch(`${url}?${qs}`, { signal: AbortSignal.timeout(20_000) })
          : await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: qs,
              signal: AbortSignal.timeout(20_000),
            });
    } catch (e: any) {
      this.logger.error(`Flow ${ruta}: sin respuesta (${e?.message})`);
      throw new FlowError('No hubo respuesta de la pasarela de pagos.');
    }
    const texto = await res.text();
    let json: any;
    try {
      json = JSON.parse(texto);
    } catch {
        this.logger.error(`Flow ${ruta}: url final ${res.url} | respuesta: ${texto.slice(0, 300)}`);

      throw new FlowError(
        `Respuesta inválida de Flow (HTTP ${res.status}).`,
        undefined,
        res.status,
      );
    }
    if (!res.ok) {
      throw new FlowError(
        json?.message || 'Error de la pasarela de pagos.',
        json?.code,
        res.status,
      );
    }
    return json as T;
  }

  crearCliente(p: { name: string; email: string; externalId: string }) {
    return this.llamar<{ customerId: string }>('POST', '/customer/create', p);
  }

  /** Elimina al cliente (y su tarjeta inscrita) en Flow. */
  eliminarCliente(customerId: string) {
    return this.llamar<unknown>('POST', '/customer/delete', { customerId });
  }

  /** Devuelve la URL a la que redirigir al navegador (url + ?token=...). */
  async iniciarRegistroTarjeta(customerId: string, urlReturn: string) {
    const r = await this.llamar<{ url: string; token: string }>(
      'POST',
      '/customer/register',
      { customerId, url_return: urlReturn },
    );
    return { token: r.token, urlRedireccion: `${r.url}?token=${r.token}` };
  }

  estadoRegistroTarjeta(token: string) {
    return this.llamar<FlowRegistro>('GET', '/customer/getRegisterStatus', {
      token,
    });
  }

  cobrar(p: {
    customerId: string;
    amount: number;
    subject: string;
    commerceOrder: string;
    optionals?: Record<string, unknown>;
  }) {
    const params: Record<string, string | number> = {
      customerId: p.customerId,
      amount: p.amount,
      subject: p.subject,
      commerceOrder: p.commerceOrder,
      currency: 'CLP',
    };
    if (p.optionals) params.optionals = JSON.stringify(p.optionals);
    return this.llamar<FlowPago>('POST', '/customer/charge', params);
  }

  estadoPagoPorOrden(commerceId: string) {
    return this.llamar<FlowPago>('GET', '/payment/getStatusByCommerceId', {
      commerceId,
    });
  }
}
