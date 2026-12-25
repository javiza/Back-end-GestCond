import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { DataSource, EntityManager } from 'typeorm';
import { RegistroCondominioDto } from './dto/registro-condominio.dto';

// Versión vigente de términos y política que el usuario acepta al registrarse.
import { POLITICA_DATOS_VERSION } from '../../common/legal/politica';

const DIAS_TRIAL = Number(process.env.SUSCRIPCION_DIAS_TRIAL || 14);
// Plan que se asigna en el registro autoservicio (su precio_mensual está en la tabla planes).
const PLAN_REGISTRO = process.env.SUSCRIPCION_PLAN_REGISTRO || 'ESENCIAL';

function slugify(texto: string): string {
  const base = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  return base || 'condominio';
}

@Injectable()
export class RegistroCondominioService {
  private readonly logger = new Logger(RegistroCondominioService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
  ) {}

  /** Crea condominio + administrador + membresía + suscripción de prueba, todo en una transacción. */
  async registrar(dto: RegistroCondominioDto) {
    const passwordHash = await bcrypt.hash(dto.admin_password, 10);

    try {
      const modalidad = dto.modalidad ?? 'TRIAL';
      const { cond, user, precio } = await this.dataSource.transaction(
        async (em) => {
          await this.validarDuplicados(em, dto);

          const direccion = `${dto.tipo_via} ${dto.calle} ${dto.numero}, ${dto.comuna}, ${dto.ciudad}, ${dto.region}`;
          const slug = await this.slugDisponible(em, dto.nombre);

          // 1) Condominio (el tenant)
          const [cond] = await em.query(
            `INSERT INTO condominios
             (nombre, slug, rut, direccion, tipo_via, calle, numero, comuna, ciudad, region,
              pais, contacto_nombre, contacto_email)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id, nombre, slug`,
            [
              dto.nombre,
              slug,
              dto.rut,
              direccion,
              dto.tipo_via,
              dto.calle,
              dto.numero,
              dto.comuna,
              dto.ciudad,
              dto.region,
              dto.pais,
              dto.admin_nombre,
              dto.correo,
            ],
          );

          // 2) Usuario administrador
          const [user] = await em.query(
            `INSERT INTO usuarios (nombre, rut, email, password, rol)
           VALUES ($1,$2,$3,$4,'administrador')
           RETURNING id, nombre, email, rol::text AS rol`,
            [dto.admin_nombre, dto.admin_rut, dto.admin_email, passwordHash],
          );

          // 2b) Constancia de la aceptación del tratamiento de datos personales
          await em.query(
            `INSERT INTO aceptaciones_datos (usuario_id, condominio_id, version_politica)
           VALUES ($1,$2,$3)`,
            [user.id, cond.id, POLITICA_DATOS_VERSION],
          );

          // 3) Membresía. Un trigger transitorio de la BD (sentri_default_membership) asigna todo
          //    usuario nuevo al condominio #1: se elimina esa fila para que el administrador
          //    quede SOLO en su propio condominio.
          await em.query(
            `DELETE FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id <> $2`,
            [user.id, cond.id],
          );
          await em.query(
            `INSERT INTO usuario_condominio (usuario_id, condominio_id, es_principal)
           VALUES ($1,$2,TRUE)
           ON CONFLICT (usuario_id, condominio_id) DO UPDATE SET es_principal = TRUE, activo = TRUE`,
            [user.id, cond.id],
          );

          // 4) Suscripción de prueba. La tarjeta se inscribe justo después (paso obligatorio en el front):
          //    en TRIAL se cobra al terminar los días gratis; en PAGAR_AHORA, apenas se inscribe.
          const plan = await em.query(
            `SELECT id, precio_mensual FROM planes WHERE codigo = $1 LIMIT 1`,
            [PLAN_REGISTRO],
          );
          let precio: number | null = null;
          if (plan.length) {
            precio =
              plan[0].precio_mensual === null
                ? null
                : Number(plan[0].precio_mensual);
            const [susc] = await em.query(
              `INSERT INTO suscripciones (condominio_id, plan_id, estado, fin_trial, modalidad_registro)
             VALUES ($1,$2,'TRIAL', NOW() + ($3 || ' days')::interval, $4)
             RETURNING id`,
              [cond.id, plan[0].id, String(DIAS_TRIAL), modalidad],
            );
            await em.query(
              `INSERT INTO suscripcion_eventos
               (suscripcion_id, condominio_id, estado_anterior, estado_nuevo, motivo, actor_usuario_id)
             VALUES ($1,$2,NULL,'TRIAL','Registro autoservicio',$3)`,
              [susc.id, cond.id, user.id],
            );
          } else {
            this.logger.warn(
              `Plan ${PLAN_REGISTRO} no existe: el condominio quedó sin suscripción.`,
            );
          }

          return { cond, user, precio };
        },
      );

      const payload = {
        sub: user.id,
        email: user.email,
        rol: user.rol,
        nombre: user.nombre,
        id_guardia: null,
        condominio_id: cond.id,
        tv: 0, // usuario recién creado: token_version parte en 0
      };
      const access_token = this.jwtService.sign(payload, {
        expiresIn: process.env.JWT_EXPIRES_IN || '12h',
      });

      this.logger.log(`Condominio registrado: #${cond.id} (${cond.slug})`);
      return {
        message: 'Organización registrada correctamente',
        access_token,
        user: {
          id: user.id,
          id_guardia: null,
          nombre: user.nombre,
          email: user.email,
          rol: user.rol,
          condominio_id: cond.id,
          condominio_nombre: cond.nombre,
        },
        condominio: { id: cond.id, nombre: cond.nombre, slug: cond.slug },
        suscripcion: {
          estado: 'TRIAL',
          modalidad,
          dias_trial: DIAS_TRIAL,
          precio_mensual: precio,
          // el front debe llevar al administrador a inscribir su tarjeta
          requiere_tarjeta: !!(
            process.env.FLOW_API_KEY && process.env.FLOW_SECRET_KEY
          ),
        },
      };
    } catch (e: any) {
      if (e instanceof ConflictException) throw e;
      // carrera entre dos registros simultáneos: la BD hace cumplir la unicidad
      if (e?.code === '23505') {
        throw new ConflictException(
          'Ya existe un registro con esos datos (RUT o correo).',
        );
      }
      throw e;
    }
  }

  private async validarDuplicados(
    em: EntityManager,
    dto: RegistroCondominioDto,
  ) {
    const email = await em.query(`SELECT 1 FROM usuarios WHERE email = $1`, [
      dto.admin_email,
    ]);
    if (email.length)
      throw new ConflictException('Ya existe un usuario con ese correo.');

    const rutUser = await em.query(`SELECT 1 FROM usuarios WHERE rut = $1`, [
      dto.admin_rut,
    ]);
    if (rutUser.length)
      throw new ConflictException('Ya existe un usuario con ese RUT.');

    const rutCond = await em.query(`SELECT 1 FROM condominios WHERE rut = $1`, [
      dto.rut,
    ]);
    if (rutCond.length)
      throw new ConflictException(
        'Ya existe una organización registrada con ese RUT.',
      );
  }

  private async slugDisponible(
    em: EntityManager,
    nombre: string,
  ): Promise<string> {
    const base = slugify(nombre);
    let candidato = base;
    for (let i = 0; i < 8; i++) {
      const r = await em.query(`SELECT 1 FROM condominios WHERE slug = $1`, [
        candidato,
      ]);
      if (!r.length) return candidato;
      candidato = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
}
