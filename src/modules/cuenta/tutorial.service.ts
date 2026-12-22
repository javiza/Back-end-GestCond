import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TUTORIAL_VERSION } from '../../common/tutorial';
import type { UsuarioAutenticado } from '../auth/sesion-validator.service';

export type EstadoTutorialVisto = 'completado' | 'omitido';

/**
 * Recuerda, por persona, si ya vio el tutorial guiado de la versión vigente.
 * Vive en el servidor (no en el navegador) para que no reaparezca al entrar desde otro equipo o sesión.
 */
@Injectable()
export class TutorialService {
  constructor(private readonly ds: DataSource) {}

  async estado(u: UsuarioAutenticado) {
    const [fila] = await this.ds.query(
      `SELECT estado, visto_en FROM tutoriales_vistos WHERE usuario_id = $1 AND version = $2`,
      [u.id, TUTORIAL_VERSION],
    );
    return {
      version_vigente: TUTORIAL_VERSION,
      visto: !!fila,
      estado: (fila?.estado ?? null) as EstadoTutorialVisto | null,
      visto_en: fila?.visto_en ?? null,
    };
  }

  /** Marca la versión vigente como vista. Repetirlo no falla ni duplica. */
  async marcarVisto(u: UsuarioAutenticado, estado: EstadoTutorialVisto) {
    await this.ds.query(
      `INSERT INTO tutoriales_vistos (usuario_id, version, estado)
       VALUES ($1, $2, $3)
       ON CONFLICT (usuario_id, version) DO UPDATE SET estado = EXCLUDED.estado, visto_en = CURRENT_TIMESTAMP`,
      [u.id, TUTORIAL_VERSION, estado],
    );
    return this.estado(u);
  }
}
