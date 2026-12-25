import { tipoUnidadDe, traducirUnidad } from '../../common/terminologia/unidad';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CasaContacto } from './entities/acceso.entities';
import { UpsertContactoDto } from './dto/acceso.dto';
import { normalizarTelefono } from './acceso.types';

@Injectable()
export class CasaContactosService {
  constructor(private readonly ds: DataSource) {}

  listar(condominioId: number, idCasa?: number) {
    return this.ds.getRepository(CasaContacto).find({
      where: idCasa
        ? { condominio_id: condominioId, id_casa: idCasa, activo: true }
        : { condominio_id: condominioId, activo: true },
      order: { id_casa: 'ASC', rol: 'ASC' },
    });
  }

  /**
   * Directorio de una casa: todas las personas con las que se puede hablar (residentes activos,
   * sus familiares activos y los responsables designados), sin repetidos. Una misma persona
   * (mismo teléfono) aparece una sola vez, con sus roles combinados.
   */
  async directorio(condominioId: number, idCasa: number) {
    const casa = await this.ds.query(
      `SELECT id, direccion FROM casas WHERE id = $1 AND condominio_id = $2`,
      [idCasa, condominioId],
    );
    if (!casa.length)
      throw new NotFoundException('La casa no existe en tu condominio.');

    const tipo = await tipoUnidadDe(this.ds, condominioId);
    const [residentes, familiares, designados] = await Promise.all([
      this.ds.query(
        `SELECT id, nombre, telefono, email, es_dueno FROM residentes
          WHERE condominio_id = $1 AND id_casa = $2 AND activo ORDER BY es_dueno DESC, id`,
        [condominioId, idCasa],
      ),
      this.ds.query(
        `SELECT f.id, f.nombre, f.telefono, f.email, f.parentesco, r.nombre AS residente
           FROM familiares f JOIN residentes r ON r.id = f.id_residente
          WHERE f.condominio_id = $1 AND r.id_casa = $2 AND f.activo AND r.activo
          ORDER BY f.id`,
        [condominioId, idCasa],
      ),
      this.ds.query(
        `SELECT id, id_residente, nombre, telefono, rol FROM casa_contactos
          WHERE condominio_id = $1 AND id_casa = $2 AND activo`,
        [condominioId, idCasa],
      ),
    ]);

    type Persona = {
      clave: string;
      nombre: string;
      telefono: string | null;
      email: string | null;
      relacion: string;
      id_residente: number | null;
      rol_responsable: 'PRINCIPAL' | 'SEGUNDO' | null;
      id_contacto: number | null;
    };
    const personas: Persona[] = [];
    const porClave = new Map<string, Persona>();
    const claveDe = (tel: string | null, nombre: string) =>
      tel ? `tel:${tel}` : `nom:${nombre.trim().toLowerCase()}`;
    const agregar = (p: Omit<Persona, 'clave'>) => {
      const clave = claveDe(p.telefono, p.nombre);
      const previa = porClave.get(clave);
      if (previa) {
        // Misma persona: se completan los datos que falten, sin duplicarla.
        previa.email ??= p.email;
        previa.id_residente ??= p.id_residente;
        previa.rol_responsable ??= p.rol_responsable;
        previa.id_contacto ??= p.id_contacto;
        return;
      }
      const nueva = { clave, ...p };
      porClave.set(clave, nueva);
      personas.push(nueva);
    };

    for (const r of residentes)
      agregar({
        nombre: r.nombre,
        telefono: normalizarTelefono(r.telefono),
        email: r.email ?? null,
        relacion: traducirUnidad(
          r.es_dueno ? 'Residente · Dueño' : 'Residente',
          tipo,
        ),
        id_residente: r.id,
        rol_responsable: null,
        id_contacto: null,
      });
    for (const f of familiares)
      agregar({
        nombre: f.nombre,
        telefono: normalizarTelefono(f.telefono),
        email: f.email ?? null,
        relacion: `${f.parentesco || traducirUnidad('Familiar', tipo)} de ${f.residente}`,
        id_residente: null,
        rol_responsable: null,
        id_contacto: null,
      });
    for (const d of designados)
      agregar({
        nombre: d.nombre,
        telefono: normalizarTelefono(d.telefono) ?? d.telefono,
        email: null,
        relacion: 'Contacto designado',
        id_residente: d.id_residente,
        rol_responsable: d.rol,
        id_contacto: d.id,
      });
    // Si la persona designada ya existía (residente/familiar), se marca su rol aunque agregar() la fusionó.
    for (const d of designados) {
      const p = porClave.get(
        claveDe(normalizarTelefono(d.telefono) ?? d.telefono, d.nombre),
      );
      if (p) {
        p.rol_responsable = d.rol;
        p.id_contacto = d.id;
      }
    }

    const efectivo = await this.resolver(condominioId, idCasa);
    const orden = (p: Persona) =>
      p.rol_responsable === 'PRINCIPAL'
        ? 0
        : p.rol_responsable === 'SEGUNDO'
          ? 1
          : 2;
    personas.sort((a, b) => orden(a) - orden(b));

    return {
      casa: casa[0] as { id: number; direccion: string },
      personas: personas.map(({ clave, ...p }) => {
        void clave;
        return p;
      }),
      responsable_automatico:
        !designados.some((d: any) => d.rol === 'PRINCIPAL') &&
        efectivo.principal
          ? efectivo.principal
          : null,
    };
  }

  /** Crea o reemplaza el contacto activo de ese rol para la casa (historial: el anterior queda inactivo). */
  async guardar(condominioId: number, dto: UpsertContactoDto) {
    const tel = normalizarTelefono(dto.telefono);
    if (!tel) throw new BadRequestException('Teléfono inválido.');
    const casa = await this.ds.query(
      `SELECT id FROM casas WHERE id = $1 AND condominio_id = $2`,
      [dto.id_casa, condominioId],
    );
    if (!casa.length)
      throw new NotFoundException('La casa no existe en tu condominio.');
    if (dto.id_residente) {
      const r = await this.ds.query(
        `SELECT id FROM residentes WHERE id = $1 AND condominio_id = $2 AND id_casa = $3`,
        [dto.id_residente, condominioId, dto.id_casa],
      );
      if (!r.length)
        throw new BadRequestException(
          'El residente no pertenece a esa casa en tu condominio.',
        );
    }
    return this.ds.transaction(async (m) => {
      await m.query(
        `UPDATE casa_contactos SET activo = FALSE
          WHERE condominio_id = $1 AND id_casa = $2 AND rol = $3 AND activo`,
        [condominioId, dto.id_casa, dto.rol],
      );
      const rep = m.getRepository(CasaContacto);
      return rep.save(
        rep.create({
          condominio_id: condominioId,
          id_casa: dto.id_casa,
          id_residente: dto.id_residente ?? null,
          nombre: dto.nombre.trim(),
          telefono: tel,
          rol: dto.rol,
          activo: true,
        }),
      );
    });
  }

  async desactivar(condominioId: number, id: number) {
    const r = await this.ds.query(
      `UPDATE casa_contactos SET activo = FALSE WHERE id = $1 AND condominio_id = $2 AND activo RETURNING id`,
      [id, condominioId],
    );
    if (!r.length) throw new NotFoundException('Contacto no encontrado.');
    return { ok: true };
  }

  /**
   * Responsable principal: contacto PRINCIPAL activo; si no hay, el primer residente activo de la
   * casa con teléfono utilizable. Segundo responsable: contacto SEGUNDO activo.
   */
  async resolver(condominioId: number, idCasa: number) {
    const filas = await this.ds.query(
      `SELECT rol, nombre, telefono FROM casa_contactos
        WHERE condominio_id = $1 AND id_casa = $2 AND activo`,
      [condominioId, idCasa],
    );
    let principal = filas.find((f: any) => f.rol === 'PRINCIPAL') ?? null;
    const segundo = filas.find((f: any) => f.rol === 'SEGUNDO') ?? null;
    if (!principal) {
      const res = await this.ds.query(
        `SELECT nombre, telefono FROM residentes
          WHERE condominio_id = $1 AND id_casa = $2 AND activo AND telefono IS NOT NULL
          ORDER BY id`,
        [condominioId, idCasa],
      );
      for (const r of res) {
        const tel = normalizarTelefono(r.telefono);
        if (tel) {
          principal = { rol: 'PRINCIPAL', nombre: r.nombre, telefono: tel };
          break;
        }
      }
    }
    return { principal, segundo };
  }
}
