import { BadRequestException, HttpStatus, Logger } from '@nestjs/common';
import { GlobalHttpExceptionFilter } from './http-exception.filter';

function ejecutar(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host: any = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url: '/casas', method: 'POST' }),
    }),
  };
  new GlobalHttpExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] };
}

describe('GlobalHttpExceptionFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('mantiene el mensaje de una HttpException', () => {
    const { status, body } = ejecutar(new BadRequestException('Dato inválido'));
    expect(status).toBe(HttpStatus.BAD_REQUEST);
    expect(body.message).toBe('Dato inválido');
  });

  it('traduce una violación de unicidad de PostgreSQL a 409 con mensaje claro', () => {
    const { status, body } = ejecutar({
      driverError: { code: '23505', detail: 'Key (x)=(y) already exists.' },
    });
    expect(status).toBe(HttpStatus.CONFLICT);
    expect(body.message).toBe('Ya existe un registro con esos datos.');
  });

  it('traduce una violación de clave foránea a 409', () => {
    const { status } = ejecutar({ code: '23503' });
    expect(status).toBe(HttpStatus.CONFLICT);
  });

  it('un error desconocido responde 500 sin filtrar el error interno y lo deja en el log', () => {
    const interno = Object.assign(new Error('boom'), {
      query: 'SELECT * FROM usuarios',
      parameters: ['secreto'],
    });
    const { status, body } = ejecutar(interno);
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(JSON.stringify(body)).not.toContain('secreto');
    expect(Logger.prototype.error).toHaveBeenCalled();
  });
});
