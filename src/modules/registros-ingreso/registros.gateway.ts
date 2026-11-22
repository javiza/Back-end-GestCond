import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';

/**
 * Gateway de tiempo real.
 * - El handshake exige un JWT válido (`auth: { token }` en socket.io-client).
 * - Solo administradores y guardias con condominio reciben eventos (contienen RUT, nombre y patente).
 * - Cada cliente entra únicamente a la sala de SU condominio: `condominio:<id>`.
 */
@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim())
      : ['http://localhost:4200', 'http://localhost:8100', 'https://front-end-gestcond.onrender.com'],
    credentials: true,
  },
})
export class RegistrosGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RegistrosGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(private readonly jwt: JwtService) {}

  static sala(condominioId: number): string {
    return `condominio:${condominioId}`;
  }

  handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ||
        (client.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const payload: any = this.jwt.verify(token);
      if (!['administrador', 'guardia'].includes(payload?.rol)) {
        throw new Error('rol no autorizado');
      }
      const condominioId = Number(payload?.condominio_id);
      if (!condominioId) throw new Error('usuario sin condominio');

      client.data.user = { id: payload.sub, rol: payload.rol, condominio_id: condominioId };
      client.join(RegistrosGateway.sala(condominioId));
    } catch {
      this.logger.warn(`Conexión WebSocket rechazada (${client.id})`);
      client.disconnect(true);
    }
  }

  /** `data.condominio_id` decide la sala: nunca se emite a otro condominio. */
  emitirNuevoRegistro(data: { condominio_id: number } & Record<string, any>) {
    this.server.to(RegistrosGateway.sala(data.condominio_id)).emit('actualizarRegistros', data);
  }

  emitirAlertaDelivery(registro: { condominio_id: number } & Record<string, any>) {
    this.server.to(RegistrosGateway.sala(registro.condominio_id)).emit('alerta-delivery', registro);
  }
}
