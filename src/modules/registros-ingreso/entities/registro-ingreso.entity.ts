import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Guardia } from '../../guardias/entities/guardia.entity';
import { AutorizacionQR } from '../../autorizacion_qr/entities/autorizacion_qr.entity';

@Entity('registros_ingreso')
export class RegistroIngreso {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  nombre?: string | null;

  @Column({ type: 'varchar', length: 12, nullable: true })
  rut?: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  patente?: string | null;

  @Column({
    name: 'tipo_vehiculo',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  tipoVehiculo?: string | null;

  @Column({
    name: 'autorizado_por',
    type: 'varchar',
    length: 100,
    nullable: false,
  })
  autorizadoPor: string;

  @Column({
    name: 'lugar_destino',
    type: 'varchar',
    length: 100,
    nullable: false,
  })
  lugarDestino: string;

  @Column({
    name: 'tipo_visita',
    type: 'varchar',
    length: 20,
    nullable: false,
  })
  tipoVisita: 'visita' | 'delivery' | 'trabajador';

  @Column({ name: 'fecha_hora_ingreso', type: 'timestamp' })
  fechaHoraIngreso: Date;

  @Column({ name: 'fecha_hora_salida', type: 'timestamp', nullable: true })
  fechaHoraSalida?: Date | null;

  /** Portería donde se hizo el registro (opcional; solo si el condominio las usa). */
  @Column({ name: 'id_porteria', type: 'int', nullable: true })
  id_porteria?: number | null;

  /**
   * Si es un acompañante (otra persona en el mismo vehículo), id del registro principal al que va
   * ligado. Los registros principales lo tienen en null.
   */
  @Column({ name: 'id_registro_principal', type: 'int', nullable: true })
  idRegistroPrincipal?: number | null;

  /** UUID que genera el front por cada ingreso; un reintento con la misma clave no duplica. */
  @Column({ name: 'clave_envio', type: 'uuid', nullable: true, select: false })
  claveEnvio?: string | null;

  @Column({ name: 'alerta_delivery', type: 'boolean', default: false })
  alertaDelivery: boolean;

  @Column({ name: 'alerta_leida', type: 'boolean', default: false })
  alertaLeida: boolean;

  //  FK hacia guardias (como en tu tabla)
  @ManyToOne(() => Guardia, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'id_guardia' })
  guardia: Guardia;

  @ManyToOne(() => AutorizacionQR, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'id_autorizacion_qr' })
  autorizacionQR?: AutorizacionQR | null;
}
