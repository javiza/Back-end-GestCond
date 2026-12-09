import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('porterias')
export class Porteria {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @Column({ type: 'varchar', length: 60 })
  nombre!: string;

  @Column({ type: 'boolean', default: true })
  activa!: boolean;
}
