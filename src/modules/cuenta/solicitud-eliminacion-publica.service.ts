import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { MailService } from '../comunicaciones/mail.service';
import { SolicitudEliminacionPublicaDto } from './dto/solicitud-eliminacion-publica.dto';

const SOPORTE = process.env.SOPORTE_EMAIL?.trim() || 'jonathanbust@gmail.com';
const ESTADOS_ABIERTOS = [
  'RECIBIDA',
  'EN_VERIFICACION',
  'PENDIENTE_TRANSFERENCIA',
];

/** Resultado de verificar el código; al ser unión discriminada, TypeScript sabe qué campos hay en cada caso. */
type ResultadoVerificacion =
  | { tipo: 'codigo_incorrecto' }
  | { tipo: 'sin_cuenta'; email: string; solicitudId: number }
  | {
      tipo: 'transferencia';
      email: string;
      solicitudId: number;
      condominios: string[];
    }
  | {
      tipo: 'eliminada';
      email: string;
      nombre?: string | null;
      solicitudId: number;
      evidencia: { completada_en: string; [campo: string]: unknown };
    };

@Injectable()
export class SolicitudEliminacionPublicaService {
  private readonly logger = new Logger(SolicitudEliminacionPublicaService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly mail: MailService,
  ) {}

  private secreto(): string {
    const secret =
      process.env.ACCOUNT_DELETION_OTP_SECRET || process.env.JWT_SECRET;
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException(
        'El servicio de verificación no está configurado. Contacta a soporte.',
      );
    }
    return secret;
  }

  private hashCodigo(id: number, codigo: string): string {
    return createHmac('sha256', this.secreto())
      .update(`${id}:${codigo}`)
      .digest('hex');
  }

  private coincideHash(guardado: string, calculado: string): boolean {
    const a = Buffer.from(guardado, 'hex');
    const b = Buffer.from(calculado, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async crear(dto: SolicitudEliminacionPublicaDto) {
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const [solicitud] = await this.ds.query(
      `INSERT INTO solicitudes_eliminacion_cuenta
         (nombre, email, condominio, tipo_cuenta, detalle, codigo_hash, codigo_expira_en)
       VALUES ($1,$2,$3,$4,$5,$6,now() + interval '20 minutes')
       RETURNING id, fecha_recepcion`,
      [
        dto.nombre,
        dto.email,
        dto.condominio || null,
        dto.tipo_cuenta,
        dto.detalle || null,
        this.hashCodigo(0, codigo),
      ],
    );
    // El HMAC se vuelve a calcular con el ID definitivo, por lo que nunca se almacena el código en claro.
    await this.ds.query(
      `UPDATE solicitudes_eliminacion_cuenta SET codigo_hash = $2 WHERE id = $1`,
      [solicitud.id, this.hashCodigo(solicitud.id, codigo)],
    );

    const enviado = await this.mail.enviarPlataforma({
      para: dto.email,
      asunto: `Verifica tu solicitud de eliminación REGISTERIA #${solicitud.id}`,
      texto: `Hola ${dto.nombre}:\n\nTu código de verificación es: ${codigo}\n\nVence en 20 minutos. Ingrésalo en la página de eliminación de cuenta de REGISTERIA. Nunca compartas este código.\n\nLa verificación no da de baja la organización. Si eres el único administrador de una o más organizaciones, primero deberás transferir la administración.\n\nSi no solicitaste esta operación, ignora este correo y contacta ${SOPORTE}.`,
    });
    if (!enviado.ok) {
      this.logger.error(
        `No se pudo enviar el código de la solicitud #${solicitud.id}: ${enviado.error}`,
      );
      throw new ServiceUnavailableException(
        'No pudimos enviar el código. Verifica el correo o contacta a soporte.',
      );
    }

    const aviso = await this.mail.enviarPlataforma({
      para: SOPORTE,
      asunto: `REGISTERIA: nueva solicitud de eliminación #${solicitud.id}`,
      texto: `Se recibió una solicitud individual #${solicitud.id}.\nNombre indicado: ${dto.nombre}\nCorreo a verificar: ${dto.email}\nTipo de cuenta indicado: ${dto.tipo_cuenta}\nOrganización indicada: ${dto.condominio || 'No informada'}\n\nEl titular debe verificar el correo antes de procesarse. No corresponde a la baja de una organización.`,
    });
    if (!aviso.ok)
      this.logger.warn(
        `No se pudo notificar soporte de la solicitud #${solicitud.id}: ${aviso.error}`,
      );

    return {
      ok: true,
      solicitud_id: solicitud.id,
      recibida_en: solicitud.fecha_recepcion,
      requiere_codigo: true,
      mensaje:
        'Enviamos un código al correo indicado. La cuenta no se eliminará hasta verificarlo.',
    };
  }

  async verificar(solicitudId: number, email: string, codigo: string) {
    const resultado: ResultadoVerificacion = await this.ds.transaction(
      async (m): Promise<ResultadoVerificacion> => {
        const [s] = await m.query(
          `SELECT id, nombre, email, estado, codigo_hash, codigo_expira_en, intentos_codigo, verificada_en
           FROM solicitudes_eliminacion_cuenta
          WHERE id = $1 AND lower(email) = lower($2)
          FOR UPDATE`,
          [solicitudId, email],
        );
        if (!s)
          throw new NotFoundException(
            'No encontramos una solicitud con esos datos.',
          );
        if (!ESTADOS_ABIERTOS.includes(s.estado))
          throw new ConflictException('Esta solicitud ya fue cerrada.');
        if (
          !s.codigo_hash ||
          !s.codigo_expira_en ||
          new Date(s.codigo_expira_en).getTime() < Date.now()
        ) {
          throw new BadRequestException(
            'El código venció. Envía una nueva solicitud para recibir otro.',
          );
        }
        if (Number(s.intentos_codigo) >= 5)
          throw new ConflictException(
            'Se agotaron los intentos. Contacta a soporte.',
          );
        const valido = this.coincideHash(
          s.codigo_hash,
          this.hashCodigo(s.id, codigo),
        );
        if (!valido) {
          await m.query(
            `UPDATE solicitudes_eliminacion_cuenta SET intentos_codigo = intentos_codigo + 1, estado = 'EN_VERIFICACION' WHERE id = $1`,
            [s.id],
          );
          return { tipo: 'codigo_incorrecto' };
        }

        const [u] = await m.query(
          `SELECT id, nombre, rut, email, rol::text AS rol FROM usuarios WHERE lower(email) = lower($1) FOR UPDATE`,
          [s.email],
        );
        if (!u) {
          const evidencia = {
            resultado: 'sin_cuenta_activa',
            completada_en: new Date().toISOString(),
            alcance:
              'No se encontró una cuenta activa asociada al correo verificado.',
          };
          await this.cerrarSolicitud(m, s.id, evidencia);
          return { tipo: 'sin_cuenta', email: s.email, solicitudId: s.id };
        }
        if (u.rol === 'super_admin')
          throw new ConflictException(
            'Las cuentas de administración de plataforma no se eliminan por este formulario. Contacta a soporte.',
          );

        const membresias: {
          condominio_id: number;
          nombre: string;
          rol: string;
        }[] = await m.query(
          `SELECT uc.condominio_id, c.nombre, u.rol::text AS rol
           FROM usuario_condominio uc JOIN condominios c ON c.id = uc.condominio_id
           JOIN usuarios u ON u.id = uc.usuario_id
          WHERE uc.usuario_id = $1 AND uc.activo = TRUE`,
          [u.id],
        );
        const bloqueos: string[] = [];
        if (u.rol === 'administrador') {
          for (const c of membresias) {
            const [{ otros }] = await m.query(
              `SELECT count(*)::int AS otros FROM usuario_condominio uc
               JOIN usuarios x ON x.id = uc.usuario_id
               JOIN condominios c ON c.id = uc.condominio_id
              WHERE uc.condominio_id = $1 AND c.estado <> 'INACTIVO' AND uc.activo AND x.activo
                AND x.rol::text = 'administrador' AND x.id <> $2`,
              [c.condominio_id, u.id],
            );
            if (!otros) bloqueos.push(c.nombre);
          }
        }
        if (bloqueos.length) {
          await m.query(
            `UPDATE solicitudes_eliminacion_cuenta SET estado = 'PENDIENTE_TRANSFERENCIA', verificada_en = COALESCE(verificada_en, now())
            WHERE id = $1`,
            [s.id],
          );
          return {
            tipo: 'transferencia',
            email: s.email,
            solicitudId: s.id,
            condominios: bloqueos,
          };
        }

        const evidencia = await this.eliminarCuenta(m, u, s.id);
        await this.cerrarSolicitud(m, s.id, evidencia);
        return {
          tipo: 'eliminada',
          email: s.email,
          nombre: s.nombre,
          solicitudId: s.id,
          evidencia,
        };
      },
    );

    if (resultado.tipo === 'codigo_incorrecto')
      throw new BadRequestException('El código no es correcto.');

    if (resultado.tipo === 'transferencia') {
      const lista = resultado.condominios.join(', ');
      await this.mail.enviarPlataforma({
        para: resultado.email,
        asunto: `REGISTERIA: debes transferir la administración (#${resultado.solicitudId})`,
        texto: `Verificamos tu correo, pero no podemos eliminar tu cuenta todavía porque eres el único administrador activo de: ${lista}.\n\nDesigna a otro administrador en cada organización y vuelve a ingresar el mismo código mientras siga vigente. Si venció, inicia una nueva solicitud. Esta restricción evita dejar organizaciones sin administración.\n\nSoporte: ${SOPORTE}`,
      });
      throw new ConflictException(
        `Identidad verificada. Antes de eliminar la cuenta debes designar otro administrador en: ${lista}. Luego vuelve a verificar la solicitud.`,
      );
    }

    if (resultado.tipo === 'sin_cuenta') {
      await this.mail.enviarPlataforma({
        para: resultado.email,
        asunto: `REGISTERIA: solicitud #${resultado.solicitudId} finalizada`,
        texto: `Verificamos el correo. No encontramos una cuenta activa asociada a esta dirección, por lo que no había una cuenta que eliminar.\n\nREGISTERIA · ${SOPORTE}`,
      });
      return {
        ok: true,
        solicitud_id: resultado.solicitudId,
        estado: 'RESUELTA',
        mensaje:
          'Verificación completada. No encontramos una cuenta activa asociada al correo.',
      };
    }

    const aviso = await this.mail.enviarPlataforma({
      para: resultado.email,
      asunto: `REGISTERIA: cuenta eliminada (#${resultado.solicitudId})`,
      texto: `Hola ${resultado.nombre || ''}:\n\nTu cuenta REGISTERIA y sus datos personales asociados fueron eliminados o anonimizados. Se revocaron tus sesiones y se eliminaron tus membresías de todas las organizaciones. Los registros operativos que deban mantenerse se conservaron sin los identificadores directos de tu cuenta, según la política de privacidad.\n\nNúmero de solicitud: #${resultado.solicitudId}\nFecha de cierre: ${resultado.evidencia.completada_en}\n\nEsta operación no dio de baja ninguna organización ni eliminó cuentas de otras personas.\n\nREGISTERIA · ${SOPORTE}`,
    });
    if (!aviso.ok)
      this.logger.error(
        `Cuenta eliminada, pero no se pudo enviar confirmación #${resultado.solicitudId}: ${aviso.error}`,
      );
    await this.mail.enviarPlataforma({
      para: SOPORTE,
      asunto: `REGISTERIA: eliminación individual completada #${resultado.solicitudId}`,
      texto: `Solicitud #${resultado.solicitudId} completada. Evidencia técnica: ${JSON.stringify(resultado.evidencia)}`,
    });
    return {
      ok: true,
      solicitud_id: resultado.solicitudId,
      estado: 'RESUELTA',
      evidencia: resultado.evidencia,
      mensaje:
        'La cuenta fue eliminada o anonimizada y las sesiones fueron revocadas.',
    };
  }

  private async eliminarCuenta(
    m: EntityManager,
    u: { id: number; rut: string; email: string; rol: string },
    solicitudId: number,
  ) {
    const conteos: Record<string, number> = {};
    const [{ totalMembresias }] = await m.query(
      `SELECT count(*)::int AS total FROM usuario_condominio WHERE usuario_id = $1`,
      [u.id],
    );
    const contar = async (clave: string, sql: string, params: unknown[]) => {
      const r = await m.query(sql, params);
      conteos[clave] = Number(r?.[1] ?? 0);
    };

    // Desvincular mensajes de la autoría y reemplazar los datos de contacto directos del titular.
    await m.query(
      `UPDATE comunicacion_mensajes SET creado_por = NULL,
        contraparte = CASE WHEN lower(contraparte) = lower($2) OR contraparte IN (
          SELECT telefono FROM residentes WHERE id_usuario = $1 AND telefono IS NOT NULL
          UNION SELECT telefono FROM guardias WHERE id_usuario = $1 AND telefono IS NOT NULL
        ) THEN 'Contacto eliminado' ELSE contraparte END,
        contraparte_nombre = CASE WHEN lower(contraparte) = lower($2) OR contraparte IN (
          SELECT telefono FROM residentes WHERE id_usuario = $1 AND telefono IS NOT NULL
          UNION SELECT telefono FROM guardias WHERE id_usuario = $1 AND telefono IS NOT NULL
        ) THEN NULL ELSE contraparte_nombre END
      WHERE creado_por = $1 OR lower(contraparte) = lower($2) OR contraparte IN (
        SELECT telefono FROM residentes WHERE id_usuario = $1 AND telefono IS NOT NULL
        UNION SELECT telefono FROM guardias WHERE id_usuario = $1 AND telefono IS NOT NULL
      )`,
      [u.id, u.email],
    );

    // Eliminar datos de ubicación GPS del guardia (dato especialmente sensible) y contactos asociados.
    await contar(
      'ubicaciones_gps',
      `DELETE FROM ubicaciones_guardia WHERE id_guardia IN (SELECT id FROM guardias WHERE id_usuario = $1)`,
      [u.id],
    );
    await m.query(
      `DELETE FROM casa_contactos cc WHERE cc.id_residente IN (SELECT id FROM residentes WHERE id_usuario = $1)
      AND (lower(cc.nombre) IN (SELECT lower(nombre) FROM residentes WHERE id_usuario = $1)
        OR cc.telefono IN (SELECT telefono FROM residentes WHERE id_usuario = $1 AND telefono IS NOT NULL))`,
      [u.id],
    );
    await m.query(
      `UPDATE casa_contactos SET id_residente = NULL WHERE id_residente IN (SELECT id FROM residentes WHERE id_usuario = $1)`,
      [u.id],
    );
    // Quitar el nombre del guardia de los registros operativos que él mismo registró.
    await m.query(
      `UPDATE registros_ingreso SET autorizado_por = 'Personal eliminado' WHERE id_guardia IN (SELECT id FROM guardias WHERE id_usuario = $1)`,
      [u.id],
    );

    // Quitar identidad del actor y del guardia antes de anonimizar sus fichas.
    await m.query(
      `UPDATE solicitudes_acceso SET decidido_por_usuario_id = CASE WHEN decidido_por_usuario_id = $1 THEN NULL ELSE decidido_por_usuario_id END, guardia_nombre = CASE WHEN id_guardia IN (SELECT id FROM guardias WHERE id_usuario = $1) THEN 'Personal eliminado' ELSE guardia_nombre END WHERE decidido_por_usuario_id = $1 OR id_guardia IN (SELECT id FROM guardias WHERE id_usuario = $1)`,
      [u.id],
    );

    // Revocar tickets de activación ligados a la cuenta o a sus fichas.
    await m.query(
      `UPDATE tickets_sesion SET estado = 'revocado', codigo_sufijo = '----', id_usuario = NULL,
        creado_por = CASE WHEN creado_por = $1 THEN NULL ELSE creado_por END
      WHERE id_usuario = $1 OR creado_por = $1
         OR id_residente IN (SELECT id FROM residentes WHERE id_usuario = $1)
         OR id_guardia IN (SELECT id FROM guardias WHERE id_usuario = $1)`,
      [u.id],
    );
    // Eliminar vehículos registrados a nombre de la ficha del titular y retirar sus patentes de históricos.
    await m.query(
      `UPDATE registros_ingreso SET patente = NULL WHERE patente IN
      (SELECT v.patente FROM vehiculos v JOIN residentes r ON r.id = v.id_residente WHERE r.id_usuario = $1)`,
      [u.id],
    );
    await m.query(
      `UPDATE autorizacion_qr SET patente = NULL WHERE patente IN
      (SELECT v.patente FROM vehiculos v JOIN residentes r ON r.id = v.id_residente WHERE r.id_usuario = $1)`,
      [u.id],
    );
    await m.query(
      `UPDATE solicitudes_acceso SET patente = NULL WHERE patente IN
      (SELECT v.patente FROM vehiculos v JOIN residentes r ON r.id = v.id_residente WHERE r.id_usuario = $1)`,
      [u.id],
    );
    await contar(
      'vehiculos_eliminados',
      `DELETE FROM vehiculos WHERE id_residente IN
      (SELECT id FROM residentes WHERE id_usuario = $1)`,
      [u.id],
    );

    // Fichas de residente y guardia en TODOS los condominios vinculados.
    await contar(
      'fichas_residente',
      `UPDATE residentes SET nombre = 'Persona eliminada', rut = 'A' || id,
          email = 'eliminado-' || id || '@anonimo.invalid', telefono = NULL, activo = FALSE, id_usuario = NULL WHERE id_usuario = $1`,
      [u.id],
    );
    await contar(
      'fichas_guardia',
      `UPDATE guardias SET nombre = 'Persona eliminada', rut = 'A' || id,
          email = NULL, telefono = NULL, activo = FALSE, id_usuario = NULL WHERE id_usuario = $1`,
      [u.id],
    );

    // El RUT puede figurar como visitante en varios condominios. Se elimina la relación directa.
    await contar(
      'registros_ingreso',
      `UPDATE registros_ingreso SET nombre = NULL, rut = NULL, patente = NULL
        WHERE UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) = UPPER(REPLACE(REPLACE($1, '.', ''), '-', ''))`,
      [u.rut],
    );
    await contar(
      'autorizacion_qr',
      `UPDATE autorizacion_qr SET nombre_visita = 'Persona eliminada', rut = NULL, patente = NULL
        WHERE UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) = UPPER(REPLACE(REPLACE($1, '.', ''), '-', ''))`,
      [u.rut],
    );
    await contar(
      'solicitudes_acceso',
      `UPDATE solicitudes_acceso SET nombre_visita = NULL, rut = NULL, patente = NULL
        WHERE UPPER(REPLACE(REPLACE(rut, '.', ''), '-', '')) = UPPER(REPLACE(REPLACE($1, '.', ''), '-', ''))`,
      [u.rut],
    );
    await contar(
      'solicitudes_titular',
      `UPDATE solicitudes_titular SET titular_nombre = 'Persona eliminada', titular_rut = 'A' || id,
          titular_email = NULL, detalle = NULL, resolucion = NULL
        WHERE UPPER(REPLACE(REPLACE(titular_rut, '.', ''), '-', '')) = UPPER(REPLACE(REPLACE($1, '.', ''), '-', ''))`,
      [u.rut],
    );

    // Desvincular al titular de acciones y registros donde figura como actor, conservando la trazabilidad sin su nombre.
    await m.query(
      `UPDATE autorizacion_qr SET id_usuario = NULL WHERE id_usuario = $1`,
      [u.id],
    );
    await m.query(
      `UPDATE solicitud_acceso_eventos SET actor_usuario_id = NULL, actor_nombre = 'Usuario eliminado' WHERE actor_usuario_id = $1`,
      [u.id],
    );
    await m.query(
      `UPDATE turnos_guardias_eventos SET registrado_por_usuario_id = NULL, registrado_por_nombre = 'Usuario eliminado' WHERE registrado_por_usuario_id = $1`,
      [u.id],
    );
    await m.query(
      `UPDATE condominio_acceso_config SET actualizado_por = NULL WHERE actualizado_por = $1`,
      [u.id],
    );

    // Borrar credenciales, tokens y mensajes privados; preservar el contenido operativo sin el destinatario.
    await m.query(`DELETE FROM sesiones WHERE usuario_id = $1`, [u.id]);
    await m.query(`DELETE FROM password_resets WHERE usuario_id = $1`, [u.id]);
    await m.query(`DELETE FROM password_reset_codes WHERE usuario_id = $1`, [
      u.id,
    ]);
    await m.query(`DELETE FROM notificaciones WHERE usuario_destino_id = $1`, [
      u.id,
    ]);
    await m.query(
      `UPDATE comunidad_items SET usuario_destino_id = NULL WHERE usuario_destino_id = $1`,
      [u.id],
    );
    await m.query(
      `UPDATE solicitudes_derechos SET detalle = NULL, respuesta = NULL WHERE usuario_id = $1`,
      [u.id],
    );
    await m.query(`DELETE FROM usuario_condominio WHERE usuario_id = $1`, [
      u.id,
    ]);

    const emailAnonimo = `eliminado-${u.id}@anonimo.invalid`;
    const rutAnonimo = `A${u.id}`;
    await m.query(
      `UPDATE usuarios SET nombre = 'Usuario eliminado', email = $2, rut = $3,
          password = '!', activo = FALSE, token_version = token_version + 1, desactivado_en = now()
        WHERE id = $1`,
      [u.id, emailAnonimo, rutAnonimo],
    );

    return {
      resultado: 'cuenta_anonimizada_y_desvinculada',
      solicitud_id: solicitudId,
      completada_en: new Date().toISOString(),
      membresias_eliminadas: Number(totalMembresias),
      conteos,
      acciones: [
        'sesiones_revocadas',
        'tokens_de_recuperacion_eliminados',
        'fichas_personales_anonimizadas',
        'rut_y_datos_de_visita_anonimizados',
        'membresias_eliminadas',
        'credenciales_inutilizadas',
      ],
      conservacion:
        'Se mantienen registros operativos y evidencia de aceptación cuando corresponde, pero sin nombre, RUT, correo ni acceso de la cuenta eliminada.',
    };
  }

  private async cerrarSolicitud(
    m: EntityManager,
    id: number,
    evidencia: Record<string, unknown>,
  ) {
    await m.query(
      `UPDATE solicitudes_eliminacion_cuenta
          SET estado = 'RESUELTA', fecha_resolucion = now(), resolucion = 'Solicitud verificada y procesada.',
              evidencia = $2::jsonb, nombre = NULL, email = NULL, condominio = NULL, detalle = NULL,
              codigo_hash = NULL, codigo_expira_en = NULL
        WHERE id = $1`,
      [id, JSON.stringify(evidencia)],
    );
  }
}
