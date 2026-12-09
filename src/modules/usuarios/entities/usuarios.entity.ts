import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';

export enum RolUsuario {
  ADMINISTRADOR = 'administrador',
  GUARDIA = 'guardia',
  LOCATARIO = 'locatario',
  /** Rol de plataforma: no pertenece a ningún condominio. Solo se crea con `npm run seed:superadmin`. */
  SUPER_ADMIN = 'super_admin',
}

/** Roles que se pueden asignar desde la API. SUPER_ADMIN queda fuera a propósito. */
export const ROLES_ASIGNABLES: RolUsuario[] = [
  RolUsuario.ADMINISTRADOR,
  RolUsuario.GUARDIA,
  RolUsuario.LOCATARIO,
];

@Entity('usuarios')
export class Usuario {
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ example: 'Juan Pérez' })
  @Column({ type: 'varchar', length: 100 })
  nombre: string;

  @ApiProperty({ example: '12345678-9' })
  @Column({
    unique: true,
    type: 'varchar',
    length: 12,
    comment: 'RUT chileno con guion, ej: 12345678-9',
  })
  rut: string;

  @ApiProperty({ example: 'juan@correo.cl' })
  @Column({ unique: true, type: 'varchar', length: 100 })
  email: string;

  @ApiProperty({ example: 'Password123!' })
  @Column({ type: 'varchar', length: 255, select: false })
  password: string;

  @ApiProperty({ example: 'guardia', enum: RolUsuario })
  @Column({
    type: 'enum',
    enum: RolUsuario,
  })
  rol: RolUsuario;

  @Column({ type: 'boolean', default: true })
  activo: boolean;

  /** Se incrementa para revocar todos los JWT emitidos antes (baja, cambio de clave o de rol). */
  @Column({ name: 'token_version', type: 'int', default: 0, select: false })
  token_version: number;

  @CreateDateColumn({ name: 'fecha_creacion', type: 'timestamp' })
  fecha_creacion: Date;
}
