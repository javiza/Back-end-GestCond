import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Agrega el rol 'super_admin' a usuarios.rol.
 * Soporta los dos esquemas posibles de producción:
 *   a) columna ENUM de Postgres (creada por TypeORM: usuarios_rol_enum)
 *   b) VARCHAR + CHECK (creada con condominio.sql)
 * ALTER TYPE ... ADD VALUE no puede ir dentro de una transacción en todas las versiones,
 * por eso esta migración se ejecuta sin transacción (idempotente: se puede reintentar).
 */
export class AddSuperAdminRole1764000000002 implements MigrationInterface {
  name = 'AddSuperAdminRole1764000000002';
  transaction = false as const;

  public async up(qr: QueryRunner): Promise<void> {
    const col = await qr.query(`
      SELECT data_type, udt_name FROM information_schema.columns
       WHERE table_schema='public' AND table_name='usuarios' AND column_name='rol'`);
    if (!col.length) throw new Error('No se encontró usuarios.rol');

    if (col[0].data_type === 'USER-DEFINED') {
      await qr.query(
        `ALTER TYPE "${col[0].udt_name}" ADD VALUE IF NOT EXISTS 'super_admin'`,
      );
      return;
    }

    const checks: { conname: string }[] = await qr.query(`
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'public.usuarios'::regclass AND contype = 'c'
         AND pg_get_constraintdef(oid) ILIKE '%rol%'`);
    for (const c of checks)
      await qr.query(`ALTER TABLE usuarios DROP CONSTRAINT "${c.conname}"`);
    await qr.query(`
      ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check
      CHECK (rol IN ('administrador','guardia','locatario','super_admin'))`);
  }

  public async down(qr: QueryRunner): Promise<void> {
    const col = await qr.query(`
      SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='usuarios' AND column_name='rol'`);
    if (col[0]?.data_type === 'USER-DEFINED') {
      // Postgres no permite quitar un valor de un ENUM. El valor queda sin uso (inofensivo).
      console.warn(
        '[AddSuperAdminRole.down] ENUM: el valor super_admin no se puede eliminar; queda sin uso.',
      );
      return;
    }
    const n = await qr.query(
      `SELECT count(*)::int AS n FROM usuarios WHERE rol = 'super_admin'`,
    );
    if (n[0].n > 0)
      throw new Error(
        'Hay usuarios super_admin: elimínalos o cámbialos antes de revertir.',
      );
    await qr.query(
      `ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check`,
    );
    await qr.query(`
      ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check
      CHECK (rol IN ('administrador','guardia','locatario'))`);
  }
}
