import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PersonalInterno } from '../../personal-interno/entities/personal-interno.entity';

/** Estado que informa el trabajador por WhatsApp (ASIGNADO = aún no responde). */
export enum EstadoTrabajo {
  ASIGNADO = 'ASIGNADO',
  TERMINADO = 'TERMINADO',
  PENDIENTE = 'PENDIENTE',
  NO_TERMINADO = 'NO_TERMINADO',
  NO_REALIZADO = 'NO_REALIZADO',
}

/** Situación del aviso de WhatsApp: PENDIENTE = se entrega cuando el trabajador escriba al número. */
export type EstadoAviso =
  | 'SIN_ENVIAR'
  | 'PENDIENTE'
  | 'ENVIADO'
  | 'FALLIDO'
  | 'SIN_TELEFONO';

@Entity('trabajos')
export class Trabajo {
  @ApiProperty({ example: 1, description: 'Identificador único del trabajo' })
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @ApiProperty({
    example: 'Revisión de cámaras de seguridad',
    description: 'Descripción o tipo de trabajo realizado',
  })
  @Column({ type: 'varchar', length: 100, nullable: false })
  trabajo_realizado: string;

  @ApiPropertyOptional({
    example: '2025-10-31T09:00:00.000Z',
    description: 'Fecha y hora de inicio del trabajo',
  })
  @Column({
    name: 'fecha_inicio',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  fecha_inicio: Date;

  @ApiPropertyOptional({
    example: '2025-10-31T13:30:00.000Z',
    description: 'Fecha y hora de término del trabajo',
  })
  @Column({ name: 'fecha_termino', type: 'timestamp', nullable: true })
  fecha_termino?: Date;

  @ApiProperty({
    enum: EstadoTrabajo,
    description: 'Estado informado por el trabajador',
  })
  @Column({ type: 'varchar', length: 15, default: EstadoTrabajo.ASIGNADO })
  estado: EstadoTrabajo;

  @ApiPropertyOptional({ description: 'Observación escrita por el trabajador' })
  @Column({ name: 'observacion_trabajador', type: 'text', nullable: true })
  observacion_trabajador?: string | null;

  @ApiPropertyOptional({ description: 'Cuándo respondió el trabajador' })
  @Column({ name: 'fecha_respuesta', type: 'timestamptz', nullable: true })
  fecha_respuesta?: Date | null;

  @Column({ name: 'esperando_observacion', type: 'boolean', default: false })
  esperando_observacion: boolean;

  /** Identifica el trabajo en los botones de WhatsApp. Nunca se devuelve por la API. */
  @Column({ type: 'varchar', length: 16, nullable: true, select: false })
  token?: string | null;

  @ApiProperty({
    description: 'SIN_ENVIAR, PENDIENTE, ENVIADO, FALLIDO o SIN_TELEFONO',
  })
  @Column({
    name: 'aviso_estado',
    type: 'varchar',
    length: 12,
    default: 'SIN_ENVIAR',
  })
  aviso_estado: EstadoAviso;

  @Column({ name: 'aviso_enviado_en', type: 'timestamptz', nullable: true })
  aviso_enviado_en?: Date | null;

  @Column({ name: 'aviso_error', type: 'varchar', length: 500, nullable: true })
  aviso_error?: string | null;

  @Column({ name: 'recordatorio_enviado', type: 'boolean', default: false })
  recordatorio_enviado: boolean;

  @Column({
    name: 'wa_message_id',
    type: 'varchar',
    length: 500,
    nullable: true,
    select: false,
  })
  wa_message_id?: string | null;

  @ApiProperty({
    type: () => PersonalInterno,
    description: 'Personal interno que realizó el trabajo',
  })
  @ManyToOne(() => PersonalInterno, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'id_personal_interno' })
  personal_interno: PersonalInterno;
}
