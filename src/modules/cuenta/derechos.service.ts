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

    const [condominios, aceptaciones, residentes, guardias, solicitudes, ingresos] =
      await Promise.all([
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
      ]);

    return {
      generado_en: new Date().toISOString(),
      formato: 'sentri-datos-personales/1',
      cuenta: u,
      condominios,
      fichas: { residentes, guardias },
      aceptaciones_politica: aceptaciones,
      registros_de_ingreso: ingresos,
      solicitudes_de_derechos: solicitudes,
      nota:
        'No incluye tu contraseña (solo se guarda un hash irreversible) ni datos de otras personas.',
    };
  }

  async solicitar(sesion: UsuarioAutenticado, dto: SolicitudDerechoDto) {
    const [fila] = await this.ds.query(
      `INSERT INTO solicitudes_derechos (usuario_id, condominio_id, tipo, detalle)
       VALUES ($1,$2,$3,$4)
       RETURNING id, tipo, estado, creada_en, vence_en`,
      [sesion.id, sesion.condominio_id ?? null, dto.tipo, dto.detalle ?? null],
    );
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
