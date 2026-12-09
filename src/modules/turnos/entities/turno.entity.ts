import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  ManyToMany,
  JoinTable,
  OneToMany,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { Guardia } from '../../guardias/entities/guardia.entity';
import { TurnoObservacion } from './turno-observacion.entity';
import { Porteria } from './porteria.entity';

@Entity('turnos')
export class Turno {
  @PrimaryGeneratedColumn()
  @ApiProperty({ example: 1 })
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @ApiProperty({ example: 'Inicio de turno sin novedades' })
  @Column({ type: 'text', name: 'observacion_inicio', nullable: false })
  observacion_inicio: string;

  @ApiProperty({ example: 'Finalizo turno sin novedades' })
  @Column({ type: 'text', name: 'observacion_termino', nullable: true })
  observacion_termino?: string;

  @Column({
    name: 'fecha_hora_inicio',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  fecha_hora_inicio: Date;

  @Column({
    name: 'fecha_hora_termino',
    type: 'timestamp',
    nullable: true,
  })
  fecha_hora_termino: Date | null;

  @Column({ name: 'id_guardia', type: 'int', nullable: true })
  id_guardia?: number;

  /** relación ManyToOne */
  @ManyToOne(() => Guardia, {
    nullable: true,
    onDelete: 'SET NULL',
    eager: true,
  })
  @JoinColumn({ name: 'id_guardia' })
  guardia?: Guardia;

  /**
   * Guardias que acompañan el turno. El guardia a cargo (`guardia`) es el único que registra
   * visitas, rondas e ingresos; los de apoyo solo quedan anotados como parte del turno.
   */
  @ManyToMany(() => Guardia, { eager: true })
  @JoinTable({
    name: 'turnos_guardias_apoyo',
    joinColumn: { name: 'id_turno', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'id_guardia', referencedColumnName: 'id' },
  })
  guardias_apoyo?: Guardia[];

  @Column({ name: 'id_porteria', type: 'int', nullable: true })
  id_porteria?: number | null;

  @ManyToOne(() => Porteria, {
    nullable: true,
    onDelete: 'SET NULL',
    eager: true,
  })
  @JoinColumn({ name: 'id_porteria' })
  porteria?: Porteria | null;

  /** Novedades anotadas durante el turno, en orden de hora. */
  @OneToMany(() => TurnoObservacion, (o) => o.turno)
  observaciones?: TurnoObservacion[];
}
