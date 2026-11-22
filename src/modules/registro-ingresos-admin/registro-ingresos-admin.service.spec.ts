import { RegistroIngresosAdminService } from './registro-ingresos-admin.service';

describe('RegistroIngresosAdminService', () => {
  it('listarTodasVisitas solo consulta el condominio del administrador', async () => {
    const repo: any = { find: jest.fn().mockResolvedValue([]) };
    await new RegistroIngresosAdminService(repo).listarTodasVisitas(9);
    expect(repo.find.mock.calls[0][0].where).toEqual({ condominio_id: 9 });
  });
});
