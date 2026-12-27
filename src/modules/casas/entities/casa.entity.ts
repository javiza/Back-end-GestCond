import { Entity, PrimaryGeneratedColumn, Column, OneToMany } from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { Residente } from '../../residentes/entities/residente.entity';
import { Vehiculo } from '../../vehiculo/entities/vehiculo.entity';

// Entidad: Casa
@Entity('casas')
export class Casa {
  @ApiProperty({ example: 1, description: 'Identificador único de la casa' })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({
    example: 'Los Lirios 123',
    description:
      'Dirección de la casa: calle, avenida o pasaje más el número de la vivienda. Es única dentro de la comunidad.',
  })
  @Column({ type: 'varchar', length: 150 })
  direccion: string;

  @Column({ name: 'condominio_id', type: 'int' })
  condominio_id!: number;

  @OneToMany(() => Residente, (residente) => residente.casa)
  residentes: Residente[];

  @OneToMany(() => Vehiculo, (vehiculo) => vehiculo.casa)
  vehiculos: Vehiculo[];
}
