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

export type TipoEventoGuardia = 'llegada' | 'salida' | 'ausencia';
export type OrigenEventoGuardia =
  | 'inicio_turno'
  | 'manual'
  | 'cierre_turno'
  | 'migracion';

/**
 * Historial de asistencia de los guardias dentro de un turno. SOLO SE AGREGAN FILAS: un trigger de
 * la base de datos impide modificarlas o borrarlas, de modo que cada llegada tardía, salida anticipada
 * o ausencia queda registrada con quién la anotó, cuándo y quién responde por el cambio.
 */
@Entity('turnos_guardias_eventos')
export class TurnoGuardiaEvento {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @Column({ name: 'id_turno', type: 'int' })
  id_turno!: number;

  @ManyToOne(() => Turno, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'id_turno' })
  turno?: Relation<Turno>;

  /** Guardia al que se refiere el evento. */
  @Column({ name: 'id_guardia', type: 'int' })
  id_guardia!: number;

  @ManyToOne(() => Guardia, { eager: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'id_guardia' })
  guardia?: Guardia;

  @Column({ type: 'varchar', length: 12 })
  tipo!: TipoEventoGuardia;

  /** Hora en que ocurrió. Es la del servidor, salvo corrección del administrador (hora_corregida). */
  @Column({ name: 'fecha_hora_evento', type: 'timestamp' })
  fecha_hora_evento!: Date;

  /** Hora real en que se anotó en el sistema; nadie puede cambiarla. */
  @Column({ name: 'fecha_hora_registro', type: 'timestamp' })
  fecha_hora_registro!: Date;

  @Column({ name: 'hora_corregida', type: 'boolean', default: false })
  hora_corregida!: boolean;

  /** Compañero presente que responde por el puesto mientras tanto. Null en los eventos automáticos. */
  @Column({ name: 'id_responsable', type: 'int', nullable: true })
  id_responsable?: number | null;

  @ManyToOne(() => Guardia, {
    eager: true,
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'id_responsable' })
  responsable?: Guardia | null;

  @Column({ type: 'text' })
  motivo!: string;

  @Column({ type: 'varchar', length: 14 })
  origen!: OrigenEventoGuardia;

  /** Quién lo anotó: 'guardia' (el encargado), 'administrador' o 'sistema'. */
  @Column({ name: 'registrado_por_rol', type: 'varchar', length: 14 })
  registrado_por_rol!: 'guardia' | 'administrador' | 'sistema';

  @Column({ name: 'registrado_por_usuario_id', type: 'int', nullable: true })
  registrado_por_usuario_id?: number | null;

  @Column({
    name: 'registrado_por_nombre',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  registrado_por_nombre?: string | null;
}
