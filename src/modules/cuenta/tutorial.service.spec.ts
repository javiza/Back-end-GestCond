import { TUTORIAL_VERSION } from '../../common/tutorial';
import { TutorialService } from './tutorial.service';

describe('TutorialService', () => {
  const user = { id: 9, condominio_id: 2 } as any;
  const mk = (filas: any[] = []) => {
    const query = jest.fn(async () => filas);
    return { svc: new TutorialService({ query } as any), query };
  };

  it('sin registro figura como no visto', async () => {
    const { svc } = mk([]);
    expect(await svc.estado(user)).toMatchObject({
      visto: false,
      estado: null,
      version_vigente: TUTORIAL_VERSION,
    });
  });

  it('con registro figura como visto con su estado', async () => {
    const { svc } = mk([
      { estado: 'omitido', visto_en: '2026-12-21T10:00:00Z' },
    ]);
    expect(await svc.estado(user)).toMatchObject({
      visto: true,
      estado: 'omitido',
    });
  });

  it('marcar como visto guarda usuario, versión vigente y estado', async () => {
    const { svc, query } = mk([{ estado: 'completado', visto_en: 'x' }]);
    await svc.marcarVisto(user, 'completado');
    expect(query.mock.calls[0][1]).toEqual([9, TUTORIAL_VERSION, 'completado']);
  });

  it('el recorrido de ronda se guarda y consulta aparte del principal', async () => {
    const { svc, query } = mk([{ estado: 'completado', visto_en: 'x' }]);
    await svc.marcarVisto(user, 'completado', 'ronda');
    const params = query.mock.calls.map((c: any[]) => c[1]);
    expect(params[0]).toEqual([9, `${TUTORIAL_VERSION}:ronda`, 'completado']);
    expect(params[1]).toEqual([9, `${TUTORIAL_VERSION}:ronda`]);
  });
});
