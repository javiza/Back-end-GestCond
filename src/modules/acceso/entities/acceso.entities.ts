import { Entity, PrimaryColumn, PrimaryGeneratedColumn, Column } from 'typeorm';
import type {
  AccionSinRespuesta,
  Paso,
  EstadoSolicitud,
  TratamientoRechazo,
} from '../acceso.types';

@Entity('condominio_acceso_config')
export class CondominioAccesoConfig {
  @PrimaryColumn({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;
  @Column({ type: 'boolean' }) usar_whatsapp!: boolean;
  @Column({ type: 'boolean' }) usar_llamada!: boolean;
  @Column({ type: 'int' }) espera_whatsapp_seg!: number;
  @Column({ type: 'int' }) espera_llamada_seg!: number;
  @Column({ type: 'boolean' }) usa_segundo_responsable!: boolean;
  @Column({ type: 'varchar', length: 30 })
  accion_sin_respuesta!: AccionSinRespuesta;
  @Column({ type: 'varchar', length: 30 })
  tratamiento_rechazo!: TratamientoRechazo;
  @Column({ type: 'boolean' }) exigir_autorizacion_previa!: boolean;
  @Column({ type: 'text', array: true }) tipos_exigidos!: string[];
  @Column({ type: 'boolean' }) emergencia_habilitada!: boolean;
  @Column({ type: 'boolean' }) emergencia_ingreso_inmediato!: boolean;
  @Column({ type: 'text', nullable: true }) emergencia_instrucciones!:
    | string
    | null;
  @Column({ type: 'jsonb' }) emergencia_contactos!: {
    nombre: string;
    telefono: string;
  }[];
  @Column({ type: 'text', nullable: true }) instrucciones_guardia!:
    | string
    | null;
  @Column({ type: 'int' }) version!: number;
  @Column({ type: 'int', nullable: true }) actualizado_por!: number | null;
  @Column({ type: 'timestamptz' }) actualizado_en!: Date;
  @Column({ type: 'timestamptz' }) creado_en!: Date;
}

@Entity('casa_contactos')
export class CasaContacto {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ name: 'condominio_id', type: 'int' }) condominio_id!: number;
  @Column({ name: 'id_casa', type: 'int' }) id_casa!: number;
  @Column({ name: 'id_residente', type: 'int', nullable: true })
  id_residente!: number | null;
  @Column({ type: 'varchar', length: 100 }) nombre!: string;
  @Column({ type: 'varchar', length: 20 }) telefono!: string;
  @Column({ type: 'varchar', length: 10 }) rol!: 'PRINCIPAL' | 'SEGUNDO';
  @Column({ type: 'boolean', default: true }) activo!: boolean;
  @Column({ name: 'creado_en', type: 'timestamptz', default: () => 'now()' })
  creado_en!: Date;
}

@Entity('solicitudes_acceso')
export class SolicitudAcceso {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ name: 'condominio_id', type: 'int' }) condominio_id!: number;
  @Column({ name: 'id_casa', type: 'int', nullable: true })
  id_casa!: number | null;
  @Column({ type: 'varchar', length: 100 }) lugar_destino!: string;
  @Column({ type: 'varchar', length: 20 }) tipo_visita!: string;
  @Column({ type: 'varchar', length: 100, nullable: true }) nombre_visita!:
    | string
    | null;
  @Column({ type: 'varchar', length: 12, nullable: true }) rut!: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) patente!:
    | string
    | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) tipo_vehiculo!:
    | string
    | null;
  @Column({ name: 'id_autorizacion_qr', type: 'int', nullable: true })
  id_autorizacion_qr!: number | null;
  @Column({ type: 'boolean', default: false }) es_emergencia!: boolean;
  @Column({ type: 'text', nullable: true }) motivo_emergencia!: string | null;
  @Column({ type: 'varchar', length: 20 }) estado!: EstadoSolicitud;
  @Column({ type: 'jsonb' }) plan!: Paso[];
  @Column({ type: 'int' }) paso_actual!: number;
  @Column({ type: 'timestamptz' }) paso_iniciado_en!: Date;
  @Column({ type: 'jsonb' }) config_snapshot!: Record<string, any>;
  @Column({ type: 'boolean', default: false }) alerta_admin!: boolean;
  @Column({ type: 'varchar', length: 25, nullable: true })
  via_autorizacion!: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true })
  autorizado_por_texto!: string | null;
  @Column({ type: 'int', nullable: true }) decidido_por_usuario_id!:
    | number
    | null;
  @Column({ type: 'varchar', length: 20, nullable: true })
  decidido_por_rol!: string | null;
  @Column({ type: 'text', nullable: true }) decision_motivo!: string | null;
  @Column({ type: 'timestamptz', nullable: true }) decidido_en!: Date | null;
  @Column({ name: 'id_guardia', type: 'int', nullable: true })
  id_guardia!: number | null;
  @Column({ type: 'varchar', length: 100, nullable: true })
  guardia_nombre!: string | null;
  @Column({ name: 'id_registro_ingreso', type: 'int', nullable: true })
  id_registro_ingreso!: number | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) creado_en!: Date;
  @Column({ type: 'timestamptz', default: () => 'now()' })
  actualizado_en!: Date;
}

@Entity('solicitud_acceso_eventos')
export class SolicitudAccesoEvento {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' }) id!: string;
  @Column({ name: 'condominio_id', type: 'int' }) condominio_id!: number;
  @Column({ name: 'id_solicitud', type: 'int' }) id_solicitud!: number;
  @Column({ type: 'varchar', length: 40 }) tipo!: string;
  @Column({ type: 'varchar', length: 20 }) actor_tipo!: string;
  @Column({ type: 'int', nullable: true }) actor_usuario_id!: number | null;
  @Column({ type: 'varchar', length: 100, nullable: true })
  actor_nombre!: string | null;
  @Column({ type: 'text', nullable: true }) motivo!: string | null;
  @Column({ type: 'jsonb', nullable: true }) detalle!: Record<
    string,
    unknown
  > | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) fecha!: Date;
}

@Entity('solicitud_acceso_notificaciones')
export class SolicitudAccesoNotificacion {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ name: 'condominio_id', type: 'int' }) condominio_id!: number;
  @Column({ name: 'id_solicitud', type: 'int' }) id_solicitud!: number;
  @Column({ type: 'varchar', length: 10 }) destinatario!:
    | 'PRINCIPAL'
    | 'SEGUNDO';
  @Column({ type: 'varchar', length: 100, nullable: true })
  nombre_destinatario!: string | null;
  @Column({ type: 'varchar', length: 10, default: 'WHATSAPP' }) canal!: string;
  @Column({ type: 'varchar', length: 20 }) telefono!: string;
  @Column({ type: 'char', length: 64 }) token_hash!: string;
  @Column({ type: 'varchar', length: 120, nullable: true })
  proveedor_msg_id!: string | null;
  @Column({ type: 'varchar', length: 15 }) estado!: string;
  @Column({ type: 'boolean', default: false }) informativa!: boolean;
  @Column({ type: 'text', nullable: true }) error!: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) creado_en!: Date;
  @Column({ type: 'timestamptz', default: () => 'now()' })
  actualizado_en!: Date;
}
