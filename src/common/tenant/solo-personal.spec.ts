import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { esEmpresa } from './solo-personal';
import { SesionesService } from '../../modules/sesiones/sesiones.service';
import { CasasImportService } from '../../modules/casas/casas-import.service';

describe('Empresa: solo administradores y guardias', () => {
  const db = (tipo: string | null) => ({
    query: jest.fn(async () => [{ tipo_unidad: tipo }]),
    transaction: jest.fn(async () => ({ ok: true })),
  });
  const admin = { id: 1, condominio_id: 2 };
  const dto = { tipo: 'locatario', id_residente: 3, password: 'x' } as any;

  it('solo el tipo empresa se considera empresa', async () => {
    expect(await esEmpresa(db('empresa'), 2)).toBe(true);
    expect(await esEmpresa(db('casas'), 2)).toBe(false);
    expect(await esEmpresa(db(null), 2)).toBe(false);
  });

  it('rechaza habilitar una sesión de locatario', async () => {
    const d = db('empresa');
    await expect(
      new SesionesService(d as any).crear(admin, dto),
    ).rejects.toThrow(ForbiddenException);
    expect(d.transaction).not.toHaveBeenCalled();
  });

  it('en una comunidad la sesión de locatario sigue permitida', async () => {
    const d = db('departamentos');
    await new SesionesService(d as any).crear(admin, dto);
    expect(d.transaction).toHaveBeenCalled();
  });

  it('rechaza la carga masiva y su plantilla', async () => {
    const s = new CasasImportService(db('empresa') as any);
    await expect(s.generarPlantilla(2)).rejects.toThrow(BadRequestException);
    await expect(s.importar(Buffer.from(''), 2)).rejects.toThrow(
      BadRequestException,
    );
  });
});
