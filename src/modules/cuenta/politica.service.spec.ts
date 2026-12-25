import { ConflictException } from '@nestjs/common';
import { POLITICA_DATOS_VERSION } from '../../common/legal/politica';
import { PoliticaService } from './politica.service';

describe('PoliticaService', () => {
  const user = { id: 7, condominio_id: 3 } as any;
  const mk = (filas: any[] = []) => {
    const query = jest.fn(async () => filas);
    return { svc: new PoliticaService({ query } as any), query };
  };

  it('sin aceptación de la versión vigente figura como no aceptada', async () => {
    const { svc } = mk([]);
    expect(await svc.estado(user)).toMatchObject({
      aceptada: false,
      version_vigente: POLITICA_DATOS_VERSION,
    });
  });

  it('con aceptación figura como aceptada', async () => {
    const { svc } = mk([{ aceptado_en: '2026-12-18T10:00:00Z' }]);
    expect((await svc.estado(user)).aceptada).toBe(true);
  });

  it('rechaza aceptar una versión que no es la vigente y no escribe nada', async () => {
    const { svc, query } = mk();
    await expect(svc.aceptar(user, '1999-01-a')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('acepta la versión vigente registrando usuario y condominio', async () => {
    const { svc, query } = mk([{ aceptado_en: 'x' }]);
    await svc.aceptar(user, POLITICA_DATOS_VERSION);
    expect(query.mock.calls[0][1]).toEqual([7, 3, POLITICA_DATOS_VERSION]);
  });
});
