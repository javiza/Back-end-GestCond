import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Usuario } from '../../usuarios/entities/usuarios.entity';
import { EmpresaContratista } from '../../empresas-contratistas/entities/empresa-contratista.entity';

@Index('idx_guardias_rut', ['rut'])
@Entity('guardias')
export class Guardia {
  @ApiProperty({ example: 1, description: 'Identificador único del guardia' })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({
    example: 'Carlos Pérez',
    description: 'Nombre completo del guardia',
  })
  @Column({ type: 'varchar', length: 100, nullable: false })
  nombre: string;

  @ApiProperty({
    example: '12345678-9',
    description: 'RUT chileno válido con guion',
  })
  @Column({
    type: 'varchar',
    length: 12,
    nullable: false,
    comment:
      'RUT chileno validado con expresión regular en DTO. Único por condominio.',
  })
  rut: string;

  @ApiPropertyOptional({
    example: '+56912345678',
    description: 'Teléfono del guardia (opcional)',
  })
  @Column({ type: 'varchar', length: 20, nullable: true })
  telefono?: string | null;

  @ApiPropertyOptional({
    example: 'carlos.perez@correo.cl',
    description: 'Correo electrónico del guardia (opcional)',
  })
  @Column({ type: 'varchar', length: 100, nullable: true })
  email?: string | null;

  @ApiProperty({
    example: true,
    description: 'Indica si el guardia está activo en el sistema',
  })
  @Column({ type: 'boolean', default: true })
  activo: boolean;

  @ApiProperty({
    example: '2025-11-04T15:00:00.000Z',
    description: 'Fecha de creación automática del registro',
  })
  @CreateDateColumn({ name: 'fecha_creacion', type: 'timestamp' })
  fecha_creacion: Date;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @ApiProperty({
    example: false,
    description:
      'Permiso para autorizar excepciones del procedimiento de contingencia de acceso',
  })
  @Column({
    name: 'puede_autorizar_excepciones',
    type: 'boolean',
    default: false,
  })
  puede_autorizar_excepciones: boolean;

  @ApiPropertyOptional({
    example: 1,
    description: 'Portería a la que está asignado el guardia (opcional)',
  })
  @Column({ name: 'id_porteria', type: 'int', nullable: true })
  id_porteria?: number | null;

  // FK opcional a usuarios (columna id_usuario NULLABLE en BD)
  @ApiPropertyOptional({ type: () => Usuario })
  @ManyToOne(() => Usuario, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'id_usuario' })
  usuario?: Usuario | null;

  // FK opcional a empresas_contratistas (columna id_empresa_contratista NULLABLE en BD)
  @ApiPropertyOptional({ type: () => EmpresaContratista })
  @ManyToOne(() => EmpresaContratista, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'id_empresa_contratista' })
  empresaContratista?: EmpresaContratista | null;
}
