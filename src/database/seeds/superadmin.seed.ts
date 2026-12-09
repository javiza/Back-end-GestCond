import 'dotenv/config';
import * as bcrypt from 'bcryptjs';
import dataSource from '../../data-source';

/**
 * Crea (o actualiza la contraseña de) el SUPER_ADMIN de la plataforma.
 * Uso:
 *   SUPERADMIN_EMAIL=... SUPERADMIN_RUT=12345678-9 SUPERADMIN_NAME="Tu Nombre" \
 *   SUPERADMIN_PASSWORD='...' npm run seed:superadmin
 * El super_admin NO pertenece a ningún condominio (no tiene fila en usuario_condominio).
 * Requiere haber ejecutado antes la migración AddSuperAdminRole.
 */
function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable ${name}`);
  return v;
}

async function main() {
  const email = need('SUPERADMIN_EMAIL').toLowerCase();
  const rut = need('SUPERADMIN_RUT');
  const nombre = need('SUPERADMIN_NAME');
  const password = need('SUPERADMIN_PASSWORD');
  if (password.length < 12)
    throw new Error(
      'La contraseña del super admin debe tener al menos 12 caracteres.',
    );
  if (!/^[0-9]{7,8}-[0-9kK]$/.test(rut))
    throw new Error('RUT con formato 12345678-9');

  await dataSource.initialize();
  const hash = await bcrypt.hash(password, 12);
  const existing = await dataSource.query(
    `SELECT id, rol::text AS rol FROM usuarios WHERE email = $1`,
    [email],
  );
  if (existing.length) {
    if (existing[0].rol !== 'super_admin') {
      throw new Error(
        `Ya existe un usuario ${email} con rol ${existing[0].rol}; usa otro correo.`,
      );
    }
    await dataSource.query(
      `UPDATE usuarios SET password = $1, activo = true, token_version = token_version + 1 WHERE id = $2`,
      [hash, existing[0].id],
    );
    console.log(
      `Super admin ${email} actualizado (sesiones anteriores invalidadas).`,
    );
  } else {
    await dataSource.query(
      `INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES ($1, $2, $3, $4, 'super_admin')`,
      [nombre, rut, email, hash],
    );
    console.log(`Super admin ${email} creado.`);
  }
  await dataSource.destroy();
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
