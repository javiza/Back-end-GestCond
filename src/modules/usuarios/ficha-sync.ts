import { BadRequestException, ConflictException } from '@nestjs/common';
import { Consultable } from '../../common/tenant/membresia';

export type TipoFicha = 'locatario' | 'guardia';

export interface UsuarioFicha {
  id: number;
  nombre: string;
  rut: string;
  email: string;
}

/**
 * Deja la ficha del condominio (residente o guardia) vinculada al usuario y con sus mismos datos:
 *  1. la ficha ya vinculada, solo si el usuario YA tenía ese rol (en otras fichas id_usuario puede
 *     apuntar al administrador que las registró);
 *  2. si no, una ficha existente con el mismo RUT y sin acceso de otra persona;
 *  3. si no hay ninguna, la crea.
 * Un locatario SIEMPRE queda asociado a una casa del condominio.
 */
export async function sincronizarFicha(
  db: Consultable,
  tipo: TipoFicha,
  usuario: UsuarioFicha,
  condominioId: number,
  opciones: { yaTeniaRol: boolean; idCasa?: number },
): Promise<void> {
  const esLocatario = tipo === 'locatario';
  const tabla = esLocatario ? 'residentes' : 'guardias';
  const columnaCasa = esLocatario ? 'x.id_casa' : 'NULL::int AS id_casa';
  const rut = usuario.rut.toUpperCase();

  const propias = opciones.yaTeniaRol
    ? await db.query(
        `SELECT x.id, ${columnaCasa} FROM ${tabla} x
          WHERE x.condominio_id = $1 AND x.id_usuario = $2
          ORDER BY x.activo DESC, x.id LIMIT 1`,
        [condominioId, usuario.id],
      )
    : [];
  const propia = propias[0];

  const coincidencias: any[] = (
    await db.query(
      `SELECT x.id, x.rut, ${columnaCasa}, x.id_usuario, u.rol::text AS rol_usuario
         FROM ${tabla} x LEFT JOIN usuarios u ON u.id = x.id_usuario
        WHERE x.condominio_id = $1 AND (UPPER(x.rut) = $2 OR LOWER(x.email) = LOWER($3))`,
      [condominioId, rut, usuario.email],
    )
  ).filter((f: any) => f.id !== propia?.id);

  const quien = esLocatario ? 'residente' : 'guardia';
  const ajena = coincidencias.find(
    (f) =>
      propia ||
      String(f.rut).toUpperCase() !== rut ||
      (f.rol_usuario === tipo && f.id_usuario !== usuario.id),
  );
  if (ajena) {
    throw new ConflictException(
      `El RUT o correo ya está registrado en la ficha de otro ${quien}.`,
    );
  }
  const ficha = propia ?? coincidencias[0];

  const idCasa = opciones.idCasa ?? ficha?.id_casa;
  if (esLocatario) {
    if (!idCasa) {
      throw new BadRequestException('Debes seleccionar la casa del locatario.');
    }
    const casa = await db.query(
      `SELECT 1 FROM casas WHERE id = $1 AND condominio_id = $2`,
      [idCasa, condominioId],
    );
    if (!casa.length) {
      throw new BadRequestException(
        `La casa ${idCasa} no existe en tu condominio.`,
      );
    }
  }

  const valores: any[] = [usuario.nombre, rut, usuario.email, usuario.id];
  if (esLocatario) valores.push(idCasa);

  let idFicha: number;
  if (ficha) {
    idFicha = ficha.id;
    // Una ficha recién vinculada queda activa; al editar se respeta su estado
    const activar = propia ? '' : ', activo = TRUE';
    const casa = esLocatario ? ', id_casa = $5' : '';
    await db.query(
      `UPDATE ${tabla} SET nombre = $1, rut = $2, email = $3, id_usuario = $4${casa}${activar}
        WHERE id = $${valores.length + 1}`,
      [...valores, ficha.id],
    );
  } else {
    const columnaNueva = esLocatario ? ', id_casa' : '';
    const marcaNueva = esLocatario ? ', $5' : '';
    const filas = await db.query(
      `INSERT INTO ${tabla} (nombre, rut, email, id_usuario${columnaNueva}, activo, condominio_id)
       VALUES ($1, $2, $3, $4${marcaNueva}, TRUE, $${valores.length + 1}) RETURNING id`,
      [...valores, condominioId],
    );
    idFicha = filas[0]?.id;
  }

  // Al estrenar el rol, otras fichas que apuntaran a este usuario dejan de contar como su acceso
  if (!opciones.yaTeniaRol && idFicha) {
    await db.query(
      `UPDATE ${tabla} SET id_usuario = NULL
        WHERE condominio_id = $1 AND id_usuario = $2 AND id <> $3`,
      [condominioId, usuario.id, idFicha],
    );
  }
}

export interface FichaConAcceso {
  id: number;
  nombre: string;
  rut: string;
  email?: string | null;
  activo: boolean;
}

/**
 * Lleva los cambios de una ficha (residente o guardia) al usuario con el que esa persona entra a
 * la app, si tiene uno propio con ese rol: nombre, RUT, correo y activo/inactivo.
 *
 * Una ficha inactiva siempre desactiva el acceso. Una ficha activa solo lo vuelve a activar si
 * `reactivar` es true (la ficha estaba inactiva): así, editar los datos de alguien no reactiva un
 * acceso que el administrador había desactivado a propósito.
 */
export async function sincronizarAcceso(
  db: Consultable,
  tipo: TipoFicha,
  ficha: FichaConAcceso,
  condominioId: number,
  reactivar = false,
): Promise<void> {
  const tabla = tipo === 'locatario' ? 'residentes' : 'guardias';
  const [acceso] = await db.query(
    `SELECT u.id, u.email, u.activo,
            EXISTS (SELECT 1 FROM usuario_condominio uc
                     WHERE uc.usuario_id = u.id AND uc.condominio_id <> $2 AND uc.activo) AS compartido
       FROM ${tabla} x JOIN usuarios u ON u.id = x.id_usuario
      WHERE x.id = $1 AND x.condominio_id = $2 AND u.rol::text = $3`,
    [ficha.id, condominioId, tipo],
  );
  // Un usuario que también pertenece a otro condominio no se modifica desde aquí
  if (!acceso || acceso.compartido) return;

  if (!ficha.email) {
    throw new BadRequestException(
      'Esta persona tiene acceso a la app: no puede quedar sin correo.',
    );
  }
  // Si se desactiva o cambia su correo, se cierran las sesiones abiertas
  const revocar = !ficha.activo || ficha.email !== acceso.email;
  await db.query(
    `UPDATE usuarios SET nombre = $2, rut = $3, email = $4, activo = $5,
            token_version = token_version + $6
      WHERE id = $1`,
    [
      acceso.id,
      ficha.nombre,
      ficha.rut.toUpperCase(),
      ficha.email,
      ficha.activo && (reactivar || acceso.activo),
      revocar ? 1 : 0,
    ],
  );
}
