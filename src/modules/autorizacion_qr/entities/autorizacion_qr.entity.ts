import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Usuario } from '../../usuarios/entities/usuarios.entity';

@Entity('autorizacion_qr')
export class AutorizacionQR {
  @ApiProperty({
    example: 1,
    description: 'Identificador único del registro de autorización QR.',
  })
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @ApiProperty({
    example: 'QR-ABCD1234',
    description: 'Código QR único asociado a la autorización de acceso.',
  })
  @Column({ name: 'codigo_qr', type: 'varchar', length: 255, unique: true })
  codigo_qr: string;

  @ApiProperty({
    example: 'Juan Gómez',
    description: 'Nombre de la persona o visita autorizada.',
  })
  @Column({
    name: 'nombre_visita',
    type: 'varchar',
    length: 100,
    nullable: false,
  })
  nombre_visita: string;

  @ApiPropertyOptional({
    example: 'Ingreso autorizado para delivery',
    description: 'Motivo o contexto de la autorización (opcional).',
  })
  @Column({ type: 'text', nullable: true })
  motivo?: string | null;

  @ApiPropertyOptional({
    example: '12345678-9',
    description: 'RUT del visitante (opcional).',
  })
  @Column({ type: 'varchar', length: 12, nullable: true })
  rut?: string | null;

  @ApiPropertyOptional({
    example: 'ABCD12',
    description: 'Patente del vehículo (opcional).',
  })
  @Column({ type: 'varchar', length: 10, nullable: true })
  patente?: string | null;

  @ApiPropertyOptional({
    example: 'auto',
    description: 'Tipo de vehículo (opcional).',
  })
  @Column({
    name: 'tipo_vehiculo',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  tipo_vehiculo?: string | null;

  @ApiProperty({
    example: 'visita',
    enum: ['visita', 'delivery', 'trabajador'],
  })
  @Column({
    name: 'tipo_visita',
    type: 'varchar',
    length: 20,
    default: 'visita',
  })
  tipo_visita: string;

  @ApiPropertyOptional({
    example: 'Casa 23',
    description:
      'Destino dentro de la comunidad. Para un locatario sale de su casa.',
  })
  @Column({
    name: 'lugar_destino',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  lugar_destino?: string | null;

  @ApiProperty({
    example: '2025-10-31T23:00:00.000Z',
    description: 'Fecha y hora en que se creó o validó el QR.',
  })
  @CreateDateColumn({
    name: 'fecha_hora',
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
  })
  fecha_hora: Date;

  @ApiPropertyOptional({
    type: () => Usuario,
    description:
      'Usuario (administrador o locatario) que generó o validó el QR.',
  })
  @ManyToOne(() => Usuario, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'id_usuario' })
  usuario?: Usuario | null;
  @Column({ type: 'boolean', default: false })
  usado: boolean;

  @ApiPropertyOptional({
    example: '2026-12-05T18:00:00.000Z',
    description:
      'Inicio del horario en que se espera la llegada. Sin valor: sin restricción.',
  })
  @Column({ name: 'llegada_desde', type: 'timestamptz', nullable: true })
  llegada_desde?: Date | null;

  @ApiPropertyOptional({
    example: '2026-12-05T21:00:00.000Z',
    description: 'Fin del horario en que se espera la llegada.',
  })
  @Column({ name: 'llegada_hasta', type: 'timestamptz', nullable: true })
  llegada_hasta?: Date | null;
}
