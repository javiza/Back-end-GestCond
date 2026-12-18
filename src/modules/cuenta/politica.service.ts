import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { POLITICA_DATOS_VERSION } from '../../common/legal/politica';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';

/**
 * Constancia de que cada persona aceptó los Términos de uso y la Política de privacidad vigentes.
 * Aplica a todos los roles: el administrador la acepta al registrar el condominio; el resto (guardias,
 * locatarios, administradores anteriores) la acepta en su primer ingreso y de nuevo si cambia la versión.
 */
@Injectable()
export class PoliticaService {
  constructor(private readonly ds: DataSource) {}

  async estado(u: UsuarioAutenticado) {
    const [fila] = await this.ds.query(
      `SELECT aceptado_en FROM aceptaciones_datos
        WHERE usuario_id = $1 AND version_politica = $2
        ORDER BY aceptado_en DESC LIMIT 1`,
      [u.id, POLITICA_DATOS_VERSION],
    );
    return {
      version_vigente: POLITICA_DATOS_VERSION,
      aceptada: !!fila,
      aceptada_en: fila?.aceptado_en ?? null,
    };
  }

  async aceptar(u: UsuarioAutenticado, version: string) {
    // Solo se puede aceptar la versión vigente: evita registrar una aceptación de un texto que ya cambió.
    if (version !== POLITICA_DATOS_VERSION) {
      throw new ConflictException(
        'Los términos cambiaron mientras los leías. Recarga la página y vuelve a leerlos.',
      );
    }
    await this.ds.query(
      `INSERT INTO aceptaciones_datos (usuario_id, condominio_id, version_politica)
       SELECT $1::int, $2::int, $3::varchar
        WHERE NOT EXISTS (SELECT 1 FROM aceptaciones_datos WHERE usuario_id = $1::int AND version_politica = $3::varchar)`,
      [u.id, u.condominio_id, POLITICA_DATOS_VERSION],
    );
    return this.estado(u);
  }
}
