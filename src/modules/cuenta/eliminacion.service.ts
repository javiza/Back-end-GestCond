import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as bcrypt from 'bcryptjs';
import { DataSource, EntityManager } from 'typeorm';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { FlowClient } from '../suscripcion/flow.client';
import { SuscripcionService } from '../suscripcion/suscripcion.service';
import { EliminarCuentaDto } from './dto/eliminar-cuenta.dto';

/** Tablas con `condominio_id` que se CONSERVAN: evidencia de cobro (obligación tributaria) y de derechos. */
const CONSERVAR = new Set([
  'condominios',
  'suscripciones',
  'pagos',
  'suscripcion_eventos',
  'tarjeta_inscripciones',
  'solicitudes_derechos',
  'solicitudes_titular',
  'aceptaciones_datos',
]);

const diasGracia = () => {
  const n = Number(process.env.ELIMINACION_DIAS_GRACIA);
  return process.env.ELIMINACION_DIAS_GRACIA?.trim() !== '' &&
    Number.isInteger(n) &&
    n >= 0
    ? n
    : 30;
};

/**
 * Eliminación de la cuenta por quien administra y paga el servicio.
 *  1. Al confirmar: se cancela la suscripción (no hay más cobros), se elimina el cliente en Flow, el
 *     condominio queda INACTIVO (nadie puede entrar) y se cierran todas las sesiones.
 *  2. Pasado el plazo de gracia (ELIMINACION_DIAS_GRACIA, 30 por defecto): se borran los datos del
 *     condominio y se anonimizan las cuentas que no pertenecen a otro condominio.
 * Se conservan solo los registros de cobro y de derechos (obligación legal / evidencia).
 */
@Injectable()
export class EliminacionService {
  private readonly logger = new Logger(EliminacionService.name);
  private corriendo = false;

  constructor(
    private readonly ds: DataSource,
    private readonly suscripcion: SuscripcionService,
    private readonly flow: FlowClient,
  ) {}

  async solicitar(sesion: UsuarioAutenticado, dto: EliminarCuentaDto) {
    const cid = Number(sesion.condominio_id);
    if (sesion.rol !== RolUsuario.ADMINISTRADOR || !cid) {
      throw new ForbiddenException(
        'Solo el administrador del condominio puede eliminar la cuenta.',
      );
    }
    const [u] = await this.ds.query(
      `SELECT password FROM usuarios WHERE id = $1 AND activo`,
      [sesion.id],
    );
    if (!u || !(await bcrypt.compare(dto.password, u.password))) {
      throw new BadRequestException('La contraseña no es correcta.');
    }
    const [c] = await this.ds.query(
      `SELECT estado, eliminacion_programada_en FROM condominios WHERE id = $1`,
      [cid],
    );
    if (!c) throw new BadRequestException('Condominio no encontrado.');
    if (c.eliminacion_programada_en)
      throw new ConflictException('La eliminación ya fue solicitada.');

    const dias = diasGracia();
    const clienteFlow = await this.suscripcion.cancelarPorEliminacion(cid);

    const [fila] = await this.ds.transaction(async (m) => {
      const r = await m.query(
        `UPDATE condominios
            SET estado = 'INACTIVO', eliminacion_programada_en = now() + make_interval(days => $2),
                eliminacion_solicitada_por = $3, fecha_actualizacion = now()
          WHERE id = $1 RETURNING eliminacion_programada_en`,
        [cid, dias, sesion.id],
      );
      // Cierra todas las sesiones de quienes pertenecen al condominio.
      await m.query(
        `UPDATE usuarios SET token_version = token_version + 1
          WHERE id IN (SELECT usuario_id FROM usuario_condominio WHERE condominio_id = $1)`,
        [cid],
      );
      await m.query(
        `UPDATE sesiones SET revocada_en = now()
          WHERE revocada_en IS NULL AND usuario_id IN (SELECT usuario_id FROM usuario_condominio WHERE condominio_id = $1)`,
        [cid],
      );
      return r;
    });

    if (clienteFlow && this.flow.configurado) {
      // El cobro ya está detenido; esto además borra la tarjeta inscrita en la pasarela.
      await this.flow
        .eliminarCliente(clienteFlow)
        .catch((e) =>
          this.logger.error(
            `Condominio #${cid}: no se pudo eliminar el cliente en Flow (${e?.message})`,
          ),
        );
    }
    this.logger.warn(
      `Eliminación solicitada: condominio #${cid} por usuario #${sesion.id}; borrado el ${fila?.eliminacion_programada_en}`,
    );
    return {
      ok: true,
      borrado_definitivo_en: fila?.eliminacion_programada_en,
      dias_de_gracia: dias,
    };
  }

  @Cron('15 4 * * *', { timeZone: 'America/Santiago' })
  async ejecutarVencidas() {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      const pendientes = await this.ds.query(
        `SELECT id FROM condominios
          WHERE eliminacion_programada_en <= now() AND eliminado_en IS NULL AND estado = 'INACTIVO'`,
      );
      for (const { id } of pendientes) {
        try {
          await this.ds.transaction((m) => this.borrar(m, id));
          this.logger.warn(
            `Condominio #${id}: datos eliminados definitivamente`,
          );
        } catch (e) {
          this.logger.error(
            `Condominio #${id}: no se pudo completar el borrado (se reintenta mañana)`,
            e as Error,
          );
        }
      }
    } finally {
      this.corriendo = false;
    }
  }

  private async borrar(m: EntityManager, cid: number) {
    // 1) Cuentas que solo pertenecen a este condominio: se anonimizan (el super admin nunca).
    await m.query(
      `UPDATE usuarios u
          SET nombre = 'Usuario eliminado', email = 'eliminado-' || u.id || '@anonimo.invalid',
              rut = 'A' || u.id, password = '!', activo = FALSE, token_version = token_version + 1
        WHERE u.rol <> 'super_admin' AND u.rut NOT LIKE 'A%'
          AND EXISTS (SELECT 1 FROM usuario_condominio x WHERE x.usuario_id = u.id AND x.condominio_id = $1)
          AND NOT EXISTS (SELECT 1 FROM usuario_condominio y WHERE y.usuario_id = u.id AND y.condominio_id <> $1 AND y.activo)`,
      [cid],
    );
    // 2) Datos del condominio: todas las tablas con condominio_id salvo las que se conservan.
    //    Hay claves foráneas entre ellas: se reintenta por pasadas hasta que no quede ninguna.
    const tablas: string[] = (
      await m.query(
        `SELECT DISTINCT c.table_name FROM information_schema.columns c
           JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
          WHERE c.table_schema = 'public' AND c.column_name = 'condominio_id' AND t.table_type = 'BASE TABLE'`,
      )
    )
      .map((r: { table_name: string }) => r.table_name)
      .filter((t: string) => !CONSERVAR.has(t));

    let restantes = tablas;
    for (let pasada = 0; pasada < 8 && restantes.length; pasada++) {
      const fallidas: string[] = [];
      for (const t of restantes) {
        await m.query('SAVEPOINT borrado');
        try {
          await m.query(`DELETE FROM "${t}" WHERE condominio_id = $1`, [cid]);
          await m.query('RELEASE SAVEPOINT borrado');
        } catch {
          await m.query('ROLLBACK TO SAVEPOINT borrado');
          fallidas.push(t);
        }
      }
      if (fallidas.length === restantes.length) break; // sin progreso
      restantes = fallidas;
    }
    if (restantes.length)
      throw new Error(`No se pudieron vaciar: ${restantes.join(', ')}`);

    // Del cobro solo se conserva lo tributario: se borran los datos de la tarjeta y del cliente.
    await m.query(
      `UPDATE suscripciones SET tarjeta_marca = NULL, tarjeta_ultimos4 = NULL, proveedor_cliente_id = NULL
        WHERE condominio_id = $1`,
      [cid],
    );
    // 3) El registro del condominio queda anonimizado (lo exigen los cobros conservados).
    await m.query(
      `UPDATE condominios
          SET nombre = 'Condominio eliminado', slug = 'eliminado-' || id, direccion = NULL,
              contacto_nombre = NULL, contacto_email = NULL, contacto_telefono = NULL,
              configuracion = '{}'::jsonb, eliminado_en = now(), fecha_actualizacion = now()
        WHERE id = $1`,
      [cid],
    );
  }
}
