import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

/**
 * Errores de PostgreSQL que un servicio no alcanzó a traducir. Se responden con un mensaje claro
 * (en vez de un 500 genérico) para que el front pueda mostrárselo al usuario.
 * https://www.postgresql.org/docs/current/errcodes-appendix.html
 */
const ERRORES_BD: Record<
  string,
  { status: number; message: string; error: string }
> = {
  '23505': {
    status: HttpStatus.CONFLICT,
    message: 'Ya existe un registro con esos datos.',
    error: 'Conflict',
  },
  '23503': {
    status: HttpStatus.CONFLICT,
    message:
      'No se pudo completar la operación porque el registro está relacionado con otros datos.',
    error: 'Conflict',
  },
  '23502': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Falta un dato obligatorio.',
    error: 'Bad Request',
  },
  '22P02': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Alguno de los datos enviados tiene un formato inválido.',
    error: 'Bad Request',
  },
  '22001': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Alguno de los datos enviados es demasiado largo.',
    error: 'Bad Request',
  },
};

/** Código SQLSTATE del error, venga directo (pg) o dentro de driverError (TypeORM QueryFailedError). */
function codigoBD(exception: unknown): string | undefined {
  const e = exception as
    | { code?: unknown; driverError?: { code?: unknown } }
    | null
    | undefined;
  const code = e?.driverError?.code ?? e?.code;
  return typeof code === 'string' ? code : undefined;
}

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: unknown = 'Internal server error';
    let error: unknown = 'Internal Server Error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'object') {
        message = (exceptionResponse as any).message || message;
        error = (exceptionResponse as any).error || status;
      } else {
        message = exceptionResponse;
        error = status;
      }
    } else {
      const traducido = ERRORES_BD[codigoBD(exception) ?? ''];
      if (traducido) {
        status = traducido.status;
        message = traducido.message;
        error = traducido.error;
      }
    }

    // Los fallos del servidor se dejan en el log (antes pasaban en silencio). Al cliente nunca se le
    // envía el error interno: puede traer la consulta SQL, sus parámetros o rutas del servidor.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const detalle =
        exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(
        `${request?.method} ${request?.url} -> ${status}`,
        detalle,
      );
    } else if (!(exception instanceof HttpException)) {
      this.logger.warn(
        `${request?.method} ${request?.url} -> ${status} (error de base de datos ${codigoBD(exception)})`,
      );
    }

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      error,
    });
  }
}
