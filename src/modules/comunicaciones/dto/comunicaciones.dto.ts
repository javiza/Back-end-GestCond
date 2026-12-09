import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const SEGURIDAD = ['SSL', 'STARTTLS', 'NINGUNA'];
const HOST = /^$|^[A-Za-z0-9.\-:]+$/;
/** Sin saltos de línea: estos textos terminan en cabeceras de correo. */
const UNA_LINEA = /^[^\r\n]*$/;

/** En todos los campos: no enviarlo = no cambiar; texto vacío = borrar. */
export class GuardarCorreoDto {
  @IsOptional() @IsBoolean() email_activo?: boolean;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(255)
  @Matches(HOST, { message: 'Servidor SMTP no válido' })
  smtp_host?: string;

  @IsOptional() @IsInt() @Min(1) @Max(65535) smtp_puerto?: number;
  @IsOptional() @IsIn(SEGURIDAD) smtp_seguridad?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(255)
  smtp_usuario?: string;
  @IsOptional() @IsString() @MaxLength(500) smtp_password?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(100)
  @Matches(UNA_LINEA)
  remitente_nombre?: string;

  @IsOptional()
  @Transform(recortar)
  @ValidateIf((_o, v) => v !== '')
  @IsEmail({}, { message: 'El correo remitente no es válido' })
  @MaxLength(255)
  remitente_email?: string;

  @IsOptional()
  @Transform(recortar)
  @ValidateIf((_o, v) => v !== '')
  @IsEmail({}, { message: 'El correo "responder a" no es válido' })
  @MaxLength(255)
  responder_a?: string;

  @IsOptional() @IsString() @MaxLength(1000) firma?: string;

  @IsOptional() @IsBoolean() imap_activo?: boolean;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(255)
  @Matches(HOST, { message: 'Servidor IMAP no válido' })
  imap_host?: string;

  @IsOptional() @IsInt() @Min(1) @Max(65535) imap_puerto?: number;
  @IsOptional() @IsIn(SEGURIDAD) imap_seguridad?: string;
  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(255)
  imap_usuario?: string;
  @IsOptional() @IsString() @MaxLength(500) imap_password?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(120)
  @Matches(UNA_LINEA)
  imap_carpeta?: string;
}

export class GuardarWhatsAppDto {
  @IsOptional() @IsBoolean() wa_activo?: boolean;

  @IsOptional()
  @Transform(recortar)
  @Matches(/^$|^\d{5,32}$/, {
    message: 'El ID del número de teléfono son solo dígitos',
  })
  wa_phone_number_id?: string;

  @IsOptional()
  @Transform(recortar)
  @Matches(/^$|^\d{5,32}$/, {
    message: 'El ID de la cuenta de WhatsApp Business son solo dígitos',
  })
  wa_business_account_id?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(1000)
  @Matches(/^[\x21-\x7e]*$/, { message: 'El token no puede tener espacios' })
  wa_token?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(200)
  wa_app_secret?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(200)
  @Matches(/^$|^.{8,}$/, {
    message: 'El token de verificación debe tener al menos 8 caracteres',
  })
  wa_verify_token?: string;

  @IsOptional()
  @Transform(recortar)
  @Matches(/^[a-z0-9_]{0,120}$/, {
    message: 'Nombre de plantilla no válido (minúsculas, números y _)',
  })
  wa_plantilla?: string;

  @IsOptional()
  @Transform(recortar)
  @Matches(/^$|^[a-z]{2}(_[A-Z]{2})?$/, {
    message: 'Idioma no válido (ej: es, es_CL)',
  })
  wa_plantilla_idioma?: string;
}

export class ProbarCorreoDto {
  @Transform(recortar)
  @IsEmail({}, { message: 'Escribe un correo de destino válido' })
  destinatario: string;
}

export class ProbarWhatsAppDto {
  @IsOptional()
  @Transform(recortar)
  @ValidateIf((_o, v) => v !== '')
  @Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'Usa el formato internacional, ej: +56912345678',
  })
  telefono?: string;
}

export class NuevoCorreoDto {
  @Transform(recortar)
  @IsEmail({}, { message: 'Escribe un correo de destino válido' })
  para: string;

  @Transform(recortar)
  @IsString()
  @IsNotEmpty({ message: 'Escribe el asunto' })
  @MaxLength(300)
  @Matches(UNA_LINEA)
  asunto: string;

  @IsString()
  @IsNotEmpty({ message: 'Escribe el mensaje' })
  @MaxLength(10000)
  texto: string;
}

export class ResponderDto {
  @Transform(recortar)
  @IsString()
  @IsNotEmpty({ message: 'Escribe la respuesta' })
  @MaxLength(4000)
  texto: string;
}
