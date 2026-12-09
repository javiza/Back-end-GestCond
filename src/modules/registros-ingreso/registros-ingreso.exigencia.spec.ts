import { ForbiddenException } from '@nestjs/common';
import { RegistrosIngresosService } from './registros-ingreso.service';

/** Si el condominio exige autorización previa, el registro directo no puede saltarse el procedimiento. */
describe('RegistrosIngresosService.create con autorización previa exigida', () => {
  const dto: any = {
    autorizado_por: 'Guardia',
    lugar_destino: 'Casa 1',
    tipo_visita: 'visita',
  };

  const crear = (consultas: Record<string, any[]>) => {
    const repo: any = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('condominio_acceso_config'))
          return consultas.config ?? [];
        if (sql.includes('FROM autorizacion_qr')) return consultas.qr ?? [];
        return [];
      }),
    };
    const turnos: any = {
      findOne: jest.fn().mockResolvedValue(null), // sin turno: corta después de la verificación
    };
    const service = new RegistrosIngresosService(
      repo,
      {} as any,
      turnos,
      {} as any,
      { emit: jest.fn() } as any,
    );
    return { service, repo, turnos };
  };

  it('bloquea el registro directo (403) cuando el tipo está exigido y no hay QR validado', async () => {
    const { service, turnos } = crear({
      config: [{ e: true, t: ['visita', 'delivery'] }],
    });
    await expect(service.create(dto, 1, 7)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(turnos.findOne).not.toHaveBeenCalled();
  });

  it('también bloquea si el QR indicado no es válido para este condominio', async () => {
    const { service } = crear({
      config: [{ e: true, t: ['visita'] }],
      qr: [],
    });
    await expect(
      service.create({ ...dto, id_autorizacion_qr: 99 }, 1, 7),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('permite el registro con un QR ya validado de este condominio y sin uso previo', async () => {
    const { service, turnos, repo } = crear({
      config: [{ e: true, t: ['visita'] }],
      qr: [{ '?column?': 1 }],
    });
    await expect(
      service.create({ ...dto, id_autorizacion_qr: 5 }, 1, 7),
    ).rejects.not.toBeInstanceOf(ForbiddenException);
    expect(turnos.findOne).toHaveBeenCalled();
    expect(repo.query.mock.calls[1][1]).toEqual([5, 7]);
  });

  it('no exige nada a tipos no incluidos ni cuando la opción está apagada', async () => {
    for (const config of [
      [{ e: true, t: ['delivery'] }],
      [{ e: false, t: ['visita'] }],
      [],
    ]) {
      const { service, turnos } = crear({ config });
      await service.create(dto, 1, 7).catch(() => undefined);
      expect(turnos.findOne).toHaveBeenCalled();
    }
  });

  it('el flujo por solicitud de acceso (viaSolicitud) no se vuelve a bloquear', async () => {
    const { service, repo, turnos } = crear({
      config: [{ e: true, t: ['visita'] }],
    });
    await service
      .create(dto, 1, 7, { viaSolicitud: true })
      .catch(() => undefined);
    expect(repo.query).not.toHaveBeenCalled();
    expect(turnos.findOne).toHaveBeenCalled();
  });
});
