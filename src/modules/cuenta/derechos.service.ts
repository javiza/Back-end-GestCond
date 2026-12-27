import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { SolicitudDerechoDto } from './dto/derechos.dto';

/**
 * Derechos del titular sobre SUS datos (acceso, portabilidad, rectificación, supresión,
 * oposición y bloqueo). El id de la persona siempre sale del token, nunca de la petición.
 */
@Injectable()
export class DerechosService {
  private readonly logger = new Logger(DerechosService.name);

  constructor(private readonly ds: DataSource) {}

  /** Acceso y portabilidad: copia de los datos de la persona en JSON (formato estructurado). */
  async exportar(sesion: UsuarioAutenticado) {
    const [u] = await this.ds.query(
      `SELECT id, nombre, rut, email, rol::text AS rol, activo FROM usuarios WHERE id = $1`,
      [sesion.id],
    );
    if (!u) throw new NotFoundException('Cuenta no encontrada.');

    const porUsuario = (sql: string) => this.ds.query(sql, [u.id]);

    const [
      condominios,
      aceptaciones,
      residentes,
      guardias,
      solicitudes,
      ingresos,
      autorizaciones,
      accesos,
      notificaciones,
    ] = await Promise.all([
      porUsuario(
        `SELECT c.nombre AS condominio, uc.activo, uc.es_principal
             FROM usuario_condominio uc JOIN condominios c ON c.id = uc.condominio_id
            WHERE uc.usuario_id = $1`,
      ),
      porUsuario(
        `SELECT version_politica, aceptado_en FROM aceptaciones_datos
            WHERE usuario_id = $1 ORDER BY aceptado_en`,
      ),
      porUsuario(
        `SELECT nombre, rut, email, telefono, es_dueno, activo, fecha_creacion
             FROM residentes WHERE id_usuario = $1`,
      ),
      porUsuario(
        `SELECT nombre, rut, email, telefono, activo, fecha_creacion
             FROM guardias WHERE id_usuario = $1`,
      ),
      porUsuario(
        `SELECT tipo, estado, creada_en, vence_en, resuelta_en
             FROM solicitudes_derechos WHERE usuario_id = $1 ORDER BY creada_en`,
      ),
      // Ingresos donde la persona figura por su RUT (como visita). Solo sus propios datos.
      this.ds.query(
        `SELECT fecha_hora_ingreso, fecha_hora_salida, patente
             FROM registros_ingreso
            WHERE UPPER(rut) = UPPER($1)
            ORDER BY fecha_hora_ingreso DESC LIMIT 5000`,
        [u.rut],
      ),
      this.ds.query(
        `SELECT nombre_visita, patente, fecha_hora FROM autorizacion_qr
            WHERE UPPER(REPLACE(rut, '.', '')) = UPPER(REPLACE($1, '.', '')) ORDER BY fecha_hora DESC LIMIT 1000`,
        [u.rut],
      ),
      this.ds.query(
        `SELECT tipo_visita, patente, estado, creado_en FROM solicitudes_acceso
            WHERE UPPER(REPLACE(rut, '.', '')) = UPPER(REPLACE($1, '.', '')) ORDER BY creado_en DESC LIMIT 1000`,
        [u.rut],
      ),
      porUsuario(
        `SELECT titulo, mensaje, creado_en FROM notificaciones
            WHERE usuario_destino_id = $1 ORDER BY creado_en DESC LIMIT 1000`,
      ),
    ]);

    return {
      generado_en: new Date().toISOString(),
      formato: 'registeria-datos-personales/1',
      cuenta: u,
      condominios,
      fichas: { residentes, guardias },
      aceptaciones_politica: aceptaciones,
      registros_de_ingreso: ingresos,
      autorizaciones_qr: autorizaciones,
      solicitudes_de_acceso: accesos,
      notificaciones,
      solicitudes_de_derechos: solicitudes,
      nota: 'No incluye tu contraseña (solo se guarda un hash irreversible) ni datos de otras personas.',
    };
  }

  async solicitar(sesion: UsuarioAutenticado, dto: SolicitudDerechoDto) {
    const [fila] = await this.ds.query(
      `INSERT INTO solicitudes_derechos (usuario_id, condominio_id, tipo, detalle)
       VALUES ($1,$2,$3,$4)
       RETURNING id, tipo, estado, creada_en, vence_en`,
      [sesion.id, sesion.condominio_id ?? null, dto.tipo, dto.detalle ?? null],
    );
    // Aviso en la app a los administradores del condominio (el responsable), con el plazo en `vence_en`.
    if (sesion.condominio_id) {
      await this.ds
        .query(
          `INSERT INTO notificaciones (condominio_id, usuario_destino_id, titulo, mensaje, tipo, referencia_tipo, referencia_id)
           SELECT $1, uc.usuario_id, 'Solicitud de derechos de datos personales',
                  'Hay una solicitud de ' || $2 || ' pendiente. Debes responderla antes del ' || to_char($3::timestamptz AT TIME ZONE 'America/Santiago', 'DD-MM-YYYY') || '.',
                  'GENERAL', 'solicitud_derecho', $4
             FROM usuario_condominio uc JOIN usuarios u ON u.id = uc.usuario_id
            WHERE uc.condominio_id = $1 AND uc.activo AND u.activo AND u.rol = 'administrador'`,
          [sesion.condominio_id, dto.tipo, fila.vence_en, fila.id],
        )
        .catch((e) =>
          this.logger.error(
            `No se pudo avisar a los administradores: ${e?.message}`,
          ),
        );
    }
    // Queda en el log para que el responsable la vea; el plazo queda en `vence_en`.
    this.logger.warn(
      `Solicitud de derechos #${fila.id} (${dto.tipo}) de usuario #${sesion.id}; vence ${new Date(fila.vence_en).toISOString().slice(0, 10)}`,
    );
    return fila;
  }

  listar(sesion: UsuarioAutenticado) {
    return this.ds.query(
      `SELECT id, tipo, estado, detalle, respuesta, creada_en, vence_en, resuelta_en
         FROM solicitudes_derechos WHERE usuario_id = $1
        ORDER BY creada_en DESC LIMIT 100`,
      [sesion.id],
    );
  }
}
