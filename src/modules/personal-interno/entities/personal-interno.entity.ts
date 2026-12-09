import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { EmpresaContratista } from '../../empresas-contratistas/entities/empresa-contratista.entity';
import { ApiProperty } from '@nestjs/swagger';

@Entity('personal_interno')
export class PersonalInterno {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @ApiProperty()
  @Column({ type: 'varchar', length: 100 })
  nombre: string;

  // Único por condominio (índice uq_personal_interno_cond_rut), no global.
  @ApiProperty()
  @Column({ type: 'varchar', length: 12 })
  rut: string;

  @ApiProperty()
  @Column({ type: 'varchar', length: 100 })
  cargo: string;

  // 🔹 FK explícita
  @ApiProperty({
    example: 1,
    description: 'ID de la empresa contratista asociada',
  })
  @Column({ type: 'int', name: 'id_empresa_contratista', nullable: true })
  id_empresa_contratista?: number | null;

  @ApiProperty({
    example: '+56912345678',
    description: 'Teléfono WhatsApp (E.164) para avisarle de sus trabajos',
    required: false,
  })
  @Column({ type: 'varchar', length: 20, nullable: true })
  telefono: string | null;

  /** Último mensaje que escribió al número del condominio (abre la ventana gratuita de 24 h). */
  @Column({
    name: 'wa_ultimo_mensaje',
    type: 'timestamptz',
    nullable: true,
    select: false,
  })
  wa_ultimo_mensaje?: Date | null;

  @ApiProperty()
  @Column({ type: 'boolean', default: true })
  activo: boolean;

  @ApiProperty()
  @CreateDateColumn({ type: 'timestamp', name: 'fecha_ingreso' })
  fecha_ingreso: Date;

  @ApiProperty()
  @Column({ type: 'timestamp', name: 'fecha_termino', nullable: true })
  fecha_termino: Date | null;

  // 🔹 Relación con la empresa contratista
  @ManyToOne(() => EmpresaContratista, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'id_empresa_contratista' })
  empresa_contratista?: EmpresaContratista | null;
}
