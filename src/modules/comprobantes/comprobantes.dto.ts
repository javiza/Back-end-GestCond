import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  IsRutChileno,
  NormalizarRut,
} from '../../common/validators/rut.validator';

export const TIPOS = ['BOLETA', 'FACTURA', 'NOTA_CREDITO'] as const;

const esFactura = (d: DatosFacturacionDto) => d.tipo_documento === 'FACTURA';

export class DatosFacturacionDto {
  @IsOptional()
  @IsIn(['BOLETA', 'FACTURA'])
  tipo_documento?: 'BOLETA' | 'FACTURA';

  @NormalizarRut()
  @IsRutChileno({ message: 'El RUT no es válido.' })
  rut: string;

  @IsString()
  @IsNotEmpty({ message: 'Falta el nombre o razón social.' })
  @MaxLength(150)
  razon_social: string;

  // Giro, dirección y comuna solo son obligatorios para factura
  @ValidateIf((d) => esFactura(d) || !!d.giro)
  @IsString()
  @IsNotEmpty({ message: 'Para factura falta el giro.' })
  @MaxLength(150)
  giro?: string;

  @ValidateIf((d) => esFactura(d) || !!d.direccion)
  @IsString()
  @IsNotEmpty({ message: 'Para factura: falta la dirección.' })
  @MaxLength(200)
  direccion?: string;

  @ValidateIf((d) => esFactura(d) || !!d.comuna)
  @IsString()
  @IsNotEmpty({ message: 'Para factura: falta la comuna.' })
  @MaxLength(80)
  comuna?: string;

  @IsEmail({}, { message: 'El correo no es válido.' })
  @MaxLength(150)
  email: string;
}

export class CrearComprobanteDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cliente_id: number;

  @IsIn(TIPOS, { message: 'Tipo de documento no válido.' })
  tipo: (typeof TIPOS)[number];

  @Type(() => Number)
  @IsInt({ message: 'El folio debe ser un número.' })
  @Min(1)
  @Max(9_999_999_999)
  folio: number;

  @Type(() => Number)
  @IsInt({ message: 'El monto debe ser un número entero en pesos.' })
  @Min(1)
  @Max(999_999_999)
  monto: number;
}
