import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class PorteriaDto {
  @IsNotEmpty({ message: 'Escribe el nombre de la portería.' })
  @IsString()
  @MaxLength(60)
  nombre!: string;

  @IsOptional()
  @IsBoolean()
  activa?: boolean;

  /** Opcional: guardias que quedan asignados a esta portería (reemplaza la lista anterior). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  ids_guardias?: number[];
}

export class UbicacionDto {
  @IsNumber()
  @IsLatitude()
  latitud!: number;

  @IsNumber()
  @IsLongitude()
  longitud!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  precision_m?: number;

  @IsIn(['envio', 'seguimiento'])
  origen!: 'envio' | 'seguimiento';

  @IsBoolean()
  para_todos!: boolean;

  /** Guardias a cargo que deben verla. */
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  ids_destinatarios!: number[];
}
