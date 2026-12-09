import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { SesionValidator } from '../auth/sesion-validator.service';
import { origenesPermitidos, tokenDeCookie } from '../auth/sesion-cookie';

/** Cada cuánto se revalida a los clientes ya conectados (baja de usuario, token_version, condominio suspendido). */
export const INTERVALO_REVALIDACION_MS = 60_000;

/**
 * Gateway de tiempo real.
 * - El handshake exige un JWT válido (`auth: { token }` en socket.io-client) y lo revalida contra la
 *   base con el mismo SesionValidator que usa el HTTP (usuario activo, token_version, membresía,
 *   condominio habilitado, guardia vigente).
 * - Los sockets ya conectados se revalidan cada minuto: una baja corta la conexión sin esperar al token.
 * - Solo administradores y guardias con condominio reciben eventos (contienen RUT, nombre y patente).
 * - Cada cliente entra únicamente a la sala de SU condominio: `condominio:<id>`.
 */
@WebSocketGateway({
  cors: {
    origin: origenesPermitidos(),
    credentials: true,
  },
})
export class RegistrosGateway
  implements OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RegistrosGateway.name);
  private timer?: NodeJS.Timeout;

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly sesion: SesionValidator,
  ) {}

  static sala(condominioId: number): string {
    return `condominio:${condominioId}`;
  }

  onModuleInit() {
    this.timer = setInterval(
      () => void this.revalidarConectados(),
      INTERVALO_REVALIDACION_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async handleConnection(client: Socket) {
    try {
      // Nativo: token en el handshake (auth.token o Authorization). Web: cookie httpOnly.
      let token =
        (client.handshake.auth?.token as string | undefined) ||
        (client.handshake.headers.authorization ?? '').replace(
          /^bearer\s+/i,
          '',
        );
      if (!token) {
        // El transporte WebSocket no aplica CORS: sin esta comprobación, cualquier otro sitio
        // podría abrir el socket con la cookie de la víctima (CSWSH) y leer RUT, nombres y patentes.
        const origen = client.handshake.headers.origin?.replace(/\/$/, '');
        if (!origen || !origenesPermitidos().includes(origen)) {
          throw new Error('origen no permitido para sesión por cookie');
        }
        token = tokenDeCookie(client.handshake) ?? '';
      }
      const payload: any = this.jwt.verify(token);

      const user = await this.sesion.validar(payload);
      if (!['administrador', 'guardia'].includes(user.rol)) {
        throw new Error('rol no autorizado');
      }
      if (!user.condominio_id) throw new Error('usuario sin condominio');

      client.data.user = {
        id: user.id,
        rol: user.rol,
        condominio_id: user.condominio_id,
      };
      client.data.payload = payload;
      void client.join(RegistrosGateway.sala(user.condominio_id));
    } catch {
      this.logger.warn(`Conexión WebSocket rechazada (${client.id})`);
      client.disconnect(true);
    }
  }

  /** Desconecta a los clientes cuyo token ya no pasa la validación. */
  async revalidarConectados() {
    const sockets = this.server?.sockets?.sockets;
    if (!sockets) return;
    for (const client of sockets.values()) {
      if (!client.data?.payload) continue;
      try {
        // La firma ya se verificó en el handshake; aquí solo se revalida contra la base.
        await this.sesion.validar(client.data.payload);
      } catch (e: any) {
        // Un error de infraestructura (BD caída) no debe expulsar a todos: solo las
        // revocaciones reales (401) cortan la conexión.
        if (e?.getStatus?.() === 401) {
          this.logger.warn(
            `Sesión WebSocket revocada, desconectando (${client.id})`,
          );
          client.disconnect(true);
        } else {
          this.logger.error(
            `No se pudo revalidar el socket ${client.id}: ${e?.message}`,
          );
        }
      }
    }
  }

  /** `data.condominio_id` decide la sala: nunca se emite a otro condominio. */
  emitirNuevoRegistro(data: { condominio_id: number } & Record<string, any>) {
    this.server
      .to(RegistrosGateway.sala(data.condominio_id))
      .emit('actualizarRegistros', data);
  }

  emitirAlertaDelivery(
    registro: { condominio_id: number } & Record<string, any>,
  ) {
    this.server
      .to(RegistrosGateway.sala(registro.condominio_id))
      .emit('alerta-delivery', registro);
  }
}
