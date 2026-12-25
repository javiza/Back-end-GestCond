import { RegistrosIngresosService } from './registros-ingreso.service';

describe('Registro de ingreso: reintento con la misma clave', () => {
  const clave = '3f1c2b9a-8d4e-4f6a-9b1c-2d3e4f5a6b7c';
  const dto = {
    clave_envio: clave,
    autorizado_por: 'Ana',
    lugar_destino: 'Casa 1',
    tipo_visita: 'visita' as const,
  };

  it('devuelve el registro existente sin guardar ni avisar de nuevo', async () => {
    const existente = { id: 7 };
    const repo = {
      findOne: jest.fn().mockResolvedValue(existente),
      save: jest.fn(),
      query: jest.fn(),
    };
    const gateway = { emitirNuevoRegistro: jest.fn() };
    const service = new RegistrosIngresosService(
      repo as any,
      {} as any,
      {} as any,
      gateway as any,
      {} as any,
    );

    await expect(service.create(dto, 1, 5)).resolves.toBe(existente);
    expect(repo.findOne.mock.calls[0][0].where).toEqual({
      claveEnvio: clave,
      condominio_id: 5,
    });
    expect(repo.save).not.toHaveBeenCalled();
    expect(gateway.emitirNuevoRegistro).not.toHaveBeenCalled();
  });
});

describe('Ingreso anotado sin conexión', () => {
  it('rechaza uno de hace más de 24 horas', async () => {
    const repo = { findOne: jest.fn(), query: jest.fn().mockResolvedValue([]) };
    const turnos = { findOne: jest.fn() };
    const service = new RegistrosIngresosService(
      repo as any,
      {} as any,
      turnos as any,
      {} as any,
      {} as any,
    );
    const hace25h = new Date(Date.now() - 25 * 3600_000).toISOString();

    await expect(
      service.create(
        {
          autorizado_por: 'Ana',
          lugar_destino: 'Casa 1',
          tipo_visita: 'visita',
          ingreso_sin_conexion: hace25h,
        },
        1,
        5,
      ),
    ).rejects.toThrow('más de 24 horas');
    expect(turnos.findOne).not.toHaveBeenCalled();
  });
});

describe('Acompañante: reintento con la misma clave', () => {
  it('no lo agrega dos veces', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ id: 9 }),
      save: jest.fn(),
    };
    const service = new RegistrosIngresosService(
      repo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.agregarAcompanantes(
        1,
        [{ nombre: 'Ana' }],
        1,
        5,
        '3f1c2b9a-8d4e-4f6a-9b1c-2d3e4f5a6b7c',
      ),
    ).resolves.toEqual([{ id: 9 }]);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
