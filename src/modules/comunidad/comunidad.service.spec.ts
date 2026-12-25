import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ComunidadService } from './comunidad.service';

describe('ComunidadService', () => {
  const admin = { id: 1, rol: 'administrador', condominio_id: 10 };
  const residente = { id: 2, rol: 'locatario', condominio_id: 10 };

  it('rechaza operar sin condominio', async () => {
    const ds: any = { query: jest.fn() };
    const service = new ComunidadService(ds);
    await expect(
      service.listar({ ...residente, condominio_id: null }, 'INCIDENTE'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('impide que un residente emita una emergencia', async () => {
    const ds: any = { transaction: jest.fn() };
    const service = new ComunidadService(ds);
    await expect(
      service.crear(residente, 'EMERGENCIA', { titulo: 'Incendio' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(ds.transaction).not.toHaveBeenCalled();
  });

  it('valida las reservas y evita solapamientos', async () => {
    const em: any = {
      query: jest
        .fn()
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce([{ id: 55 }]), // reserva que ya ocupa el espacio
    };
    const ds: any = { transaction: (fn: (manager: any) => unknown) => fn(em) };
    const service = new ComunidadService(ds);
    const desde = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const hasta = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    await expect(
      service.crear(residente, 'RESERVA', {
        titulo: 'Quincho',
        recurso: 'Quincho 1',
        fecha_inicio: desde,
        fecha_fin: hasta,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(em.query).toHaveBeenCalledTimes(2);
  });

  it('filtra las consultas por condominio y usuario residente', async () => {
    const ds: any = { query: jest.fn().mockResolvedValue([]) };
    const service = new ComunidadService(ds);
    await service.listar(residente, 'ENCOMIENDA');
    const [sql, params] = ds.query.mock.calls[0];
    expect(sql).toContain('condominio_id = $1');
    expect(sql).toContain('creado_por = $3 OR usuario_destino_id = $3');
    expect(params).toEqual([10, 'ENCOMIENDA', 2, 100]);
  });

  it('el administrador solo lista registros de su propio condominio', async () => {
    const ds: any = { query: jest.fn().mockResolvedValue([]) };
    const service = new ComunidadService(ds);
    await service.listar(admin, 'INCIDENTE');
    const [sql, params] = ds.query.mock.calls[0];
    expect(sql).toContain('condominio_id = $1');
    expect(params).toEqual([10, 'INCIDENTE', 100]);
  });
});
