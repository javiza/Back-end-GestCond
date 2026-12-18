import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomInt, timingSafeEqual } from 'crypto';
import { DataSource } from 'typeorm';
import { ESTADOS_CONDOMINIO_BLOQUEADOS } from '../../common/tenant/membresia';
import { UsuariosService } from '../usuarios/usuarios.service';
import { RolUsuario } from '../usuarios/entities/usuarios.entity';
import { MailService } from '../comunicaciones/mail.service';
import { hashCodigo } from '../comunicaciones/secretos';
import { RestablecerPasswordDto } from './dto/cuenta.dto';

export const MINUTOS_VIGENCIA = 15;
const MAX_INTENTOS = 5;
const SEGUNDOS_ENTRE_ENVIOS = 60;
const MAX_POR_HORA = 5;
const MAX_POR_DIA = 10;

const CODIGO_INVALIDO =
  'El código no es válido o venció. Revisa el último correo o pide uno nuevo.';

/** Recuperación de contraseña con un código de verificación enviado al correo de la cuenta. */
@Injectable()
export class RecuperacionService {
  private readonly logger = new Logger(RecuperacionService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly usuarios: UsuariosService,
    private readonly mail: MailService,
  ) {}

  /**
   * Responde siempre lo mismo y sin esperar el envío: ni el texto ni la demora revelan qué correos
   * están registrados.
   */
  solicitar(email: string) {
    void this.generarYEnviar(email).catch((e) =>
      this.logger.error(`Recuperación de contraseña: ${(e as Error).message}`),
    );
    return {
      message: `Si el correo está registrado, te enviamos un código de verificación. Vence en ${MINUTOS_VIGENCIA} minutos.`,
    };
  }

  async generarYEnviar(email: string): Promise<void> {
    const u = await this.usuarios.findByEmail(email);
    if (!u || !u.activo) return;
    if (u.rol !== RolUsuario.SUPER_ADMIN) {
      // Quien no puede iniciar sesión (sin condominio habilitado) tampoco recupera la clave
      const habilitado = await this.ds.query(
        `SELECT 1 FROM usuario_condominio uc JOIN condominios c ON c.id = uc.condominio_id
          WHERE uc.usuario_id = $1 AND uc.activo = TRUE AND c.estado <> ALL($2::text[]) LIMIT 1`,
        [u.id, ESTADOS_CONDOMINIO_BLOQUEADOS],
      );
      if (!habilitado.length) return;
    }

    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const id = await this.ds.transaction(async (m) => {
      // Candado por usuario: peticiones simultáneas no saltan los límites
      await m.query(`SELECT 1 FROM usuarios WHERE id = $1 FOR UPDATE`, [u.id]);
      await m.query(
        `DELETE FROM password_reset_codes WHERE usuario_id = $1 AND creado_en < now() - interval '2 days'`,
        [u.id],
      );
      const [n] = await m.query(
        `SELECT count(*) FILTER (WHERE creado_en > now() - make_interval(secs => $2))::int AS reciente,
                count(*) FILTER (WHERE creado_en > now() - interval '1 hour')::int AS hora,
                count(*) FILTER (WHERE creado_en > now() - interval '1 day')::int AS dia
           FROM password_reset_codes WHERE usuario_id = $1`,
        [u.id, SEGUNDOS_ENTRE_ENVIOS],
      );
      if (n.reciente > 0 || n.hora >= MAX_POR_HORA || n.dia >= MAX_POR_DIA) {
        return null;
      }
      // Solo vale el último código
      await m.query(
        `UPDATE password_reset_codes SET usado_en = now() WHERE usuario_id = $1 AND usado_en IS NULL`,
        [u.id],
      );
      const [fila] = await m.query(
        `INSERT INTO password_reset_codes (usuario_id, codigo_hash, email, token_version, expira_en)
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5)) RETURNING id`,
        [
          u.id,
          hashCodigo(u.id, codigo),
          u.email,
          u.token_version,
          MINUTOS_VIGENCIA,
        ],
      );
      return fila.id as number;
    });
    if (id === null) return;

    const front = (process.env.FRONT_URL ?? '').replace(/\/+$/, '');
    const r = await this.mail.enviarAUsuario(u.id, {
      para: u.email,
      asunto: 'Código de verificación para recuperar tu contraseña',
      texto: [
        `Hola ${u.nombre}:`,
        '',
        'Pediste recuperar la contraseña de tu cuenta REGISTERIA. Tu código de verificación es:',
        '',
        `    ${codigo}`,
        '',
        `Vence en ${MINUTOS_VIGENCIA} minutos y solo se puede usar una vez.`,
        ...(front
          ? [
              'Ingrésalo aquí:',
              `${front}/recuperar?email=${encodeURIComponent(u.email)}`,
            ]
          : []),
        '',
        'Si no fuiste tú, ignora este correo: tu contraseña no cambia. No compartas este código.',
      ].join('\n'),
    });
    if (!r.ok) {
      // No llegó: no debe contar para los límites ni bloquear un nuevo intento
      await this.ds.query(`DELETE FROM password_reset_codes WHERE id = $1`, [
        id,
      ]);
      this.logger.error(
        `No se pudo enviar el código al usuario ${u.id}: ${r.error}`,
      );
    }
  }

  async restablecer(dto: RestablecerPasswordDto) {
    const u = await this.usuarios.findByEmail(dto.email);
    if (!u || !u.activo) throw new BadRequestException(CODIGO_INVALIDO);

    // El intento se descuenta ANTES de comparar, de forma atómica
    const r = await this.ds.query(
      `UPDATE password_reset_codes SET intentos = intentos + 1
        WHERE id = (SELECT id FROM password_reset_codes
                     WHERE usuario_id = $1 AND usado_en IS NULL AND expira_en > now()
                     ORDER BY id DESC LIMIT 1)
          AND intentos < $2 AND usado_en IS NULL
        RETURNING id, codigo_hash, email, token_version`,
      [u.id, MAX_INTENTOS],
    );
    const fila = Array.isArray(r?.[0]) ? r[0][0] : r?.[0];
    const correcto =
      !!fila &&
      timingSafeEqual(
        Buffer.from(fila.codigo_hash),
        Buffer.from(hashCodigo(u.id, dto.codigo)),
      ) &&
      // Si cambió el correo o la contraseña desde que se pidió, el código ya no sirve
      fila.email === u.email &&
      fila.token_version === u.token_version;
    if (!correcto) throw new BadRequestException(CODIGO_INVALIDO);

    const hash = await bcrypt.hash(dto.password_nueva, 10);
    await this.ds.transaction(async (m) => {
      const usado = await m.query(
        `UPDATE password_reset_codes SET usado_en = now() WHERE id = $1 AND usado_en IS NULL RETURNING id`,
        [fila.id],
      );
      const filas = Array.isArray(usado?.[0]) ? usado[0] : usado;
      if (!filas.length) throw new BadRequestException(CODIGO_INVALIDO);
      // Cierra todas las sesiones abiertas
      await m.query(
        `UPDATE usuarios SET password = $2, token_version = token_version + 1 WHERE id = $1`,
        [u.id, hash],
      );
    });

    void this.mail
      .enviarAUsuario(u.id, {
        para: u.email,
        asunto: 'Tu contraseña fue cambiada',
        texto: `Hola ${u.nombre}:\n\nLa contraseña de tu cuenta REGISTERIA se cambió con un código de verificación. Si no fuiste tú, contacta de inmediato al administrador.`,
      })
      .catch(() => undefined);
    return { message: 'Contraseña actualizada. Ya puedes iniciar sesión.' };
  }
}
