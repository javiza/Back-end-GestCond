import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Guardia } from '../../guardias/entities/guardia.entity';
import { Turno } from './turno.entity';

/**
 * Novedad anotada por el guardia a cargo mientras el turno está en curso:
 * queda entre la observación de inicio y la de término, con su hora.
 */
@Entity('turnos_observaciones')
export class TurnoObservacion {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @Column({ name: 'id_turno', type: 'int' })
  id_turno!: number;

  @ManyToOne(() => Turno, (t) => t.observaciones, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'id_turno' })
  turno?: Relation<Turno>;

  /** Guardia que la escribió (el guardia a cargo). */
  @Column({ name: 'id_guardia', type: 'int', nullable: true })
  id_guardia?: number | null;

  @ManyToOne(() => Guardia, {
    nullable: true,
    onDelete: 'SET NULL',
    eager: true,
  })
  @JoinColumn({ name: 'id_guardia' })
  guardia?: Guardia | null;

  @Column({ type: 'text' })
  observacion!: string;

  @Column({ name: 'fecha_hora', type: 'timestamp' })
  fecha_hora!: Date;

  /** Solo se llena si la observación se editó después de escribirla. */
  @Column({ name: 'fecha_edicion', type: 'timestamp', nullable: true })
  fecha_edicion?: Date | null;
}
