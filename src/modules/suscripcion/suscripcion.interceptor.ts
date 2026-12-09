import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { PERMITIR_SIN_SUSCRIPCION } from './permitir-sin-suscripcion.decorator';
import { SuscripcionService } from './suscripcion.service';

/**
 * Bloquea con 402 las peticiones autenticadas de un condominio sin suscripción vigente (sin tarjeta,
 * prueba vencida, pago suspendido...). Es un interceptor global porque corre DESPUÉS de los guards
 * de cada controlador, cuando req.user ya está resuelto. El código del bloqueo viaja en `error`.
 */
@Injectable()
export class SuscripcionInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly suscripcion: SuscripcionService,
  ) {}

  async intercept(
    ctx: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    if (ctx.getType() !== 'http') return next.handle();

    const libre = this.reflector.getAllAndOverride<boolean>(
      PERMITIR_SIN_SUSCRIPCION,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (libre) return next.handle();

    const user = ctx.switchToHttp().getRequest().user;
    if (!user || user.rol === 'super_admin' || !user.condominio_id) {
      return next.handle();
    }

    const acceso = await this.suscripcion.accesoDe(Number(user.condominio_id));
    if (acceso.bloqueado) {
      throw new HttpException(
        { message: acceso.mensaje, error: acceso.codigo },
        402,
      );
    }
    return next.handle();
  }
}
