import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  TurnosAsistenciaService,
  ActorAsistencia,
} from './turnos-asistencia.service';

/** Repos en memoria: solo lo que usa el servicio. */
function montar() {
  const g = (id: number, nombre: string) => ({
    id,
    nombre,
    condominio_id: 1,
    activo: true,
  });
  const G = { 1: g(1, 'Ana'), 2: g(2, 'Beto'), 3: g(3, 'Carla') } as Record<
    number,
    any
  >;
  const turno: any = {
    id: 10,
    condominio_id: 1,
    id_guardia: 1,
    guardia: G[1],
    guardias_apoyo: [G[2]],
    fecha_hora_inicio: new Date('2026-12-05T08:00:00'),
    fecha_hora_termino: null,
    observacion_termino: null,
  };
  const evs: any[] = [];
  let n = 1;
  const ev = (id_guardia: number, tipo: string, hora: string) =>
    evs.push({
      id: n++,
      id_turno: 10,
      id_guardia,
      tipo,
      fecha_hora_evento: new Date(hora),
      origen: 'inicio_turno',
      guardia: G[id_guardia],
    });
  ev(1, 'llegada', '2026-12-05T08:00:00');
  ev(2, 'llegada', '2026-12-05T08:00:00');

  const ocupados: any[] = [];
  const turnos = {
    query: async () => ocupados,
    findOne: async () => turno,
    save: async (t: any) => t,
    findOneOrFail: async () => turno,
    count: async () => 0,
  };
  const guardias = {
    findOne: async ({ where }: any) =>
      where.condominio_id ? G[where.id] : G[where.id],
    findOneOrFail: async ({ where }: any) => G[where.id],
  };
  const eventos = {
    find: async () =>
      [...evs].sort(
        (a, b) => +a.fecha_hora_evento - +b.fecha_hora_evento || a.id - b.id,
      ),
    create: (x: any) => x,
    save: async (x: any) => {
      const e = {
        ...x,
        id: n++,
        guardia: G[x.id_guardia],
        responsable: G[x.id_responsable],
      };
      evs.push(e);
      return e;
    },
  };
  const svc = new TurnosAsistenciaService(
    turnos as any,
    guardias as any,
    eventos as any,
  );
  return { svc, turno, evs, G, ocupados };
}

const encargado: ActorAsistencia = {
  rol: 'guardia',
  usuarioId: 5,
  idGuardia: 1,
  nombre: 'Ana',
};
const apoyo: ActorAsistencia = {
  rol: 'guardia',
  usuarioId: 6,
  idGuardia: 2,
  nombre: 'Beto',
};
const admin: ActorAsistencia = {
  rol: 'administrador',
  usuarioId: 1,
  idGuardia: null,
  nombre: 'Admin',
};

describe('TurnosAsistenciaService', () => {
  it('rechaza el cambio sin compañero responsable', async () => {
    const { svc } = montar();
    await expect(
      svc.registrar(
        10,
        { tipo: 'salida', id_guardia: 2, motivo: 'Cita médica' },
        1,
        encargado,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('el responsable no puede ser el mismo guardia ni alguien que no está presente', async () => {
    const { svc } = montar();
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'salida',
          id_guardia: 2,
          id_responsable: 2,
          motivo: 'Cita médica',
        },
        1,
        encargado,
      ),
    ).rejects.toThrow(/otro guardia/);
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'llegada',
          id_guardia: 3,
          id_responsable: 3,
          motivo: 'Llegó tarde',
        },
        1,
        encargado,
      ),
    ).rejects.toThrow();
  });

  it('un guardia de apoyo no puede registrar cambios (solo el encargado)', async () => {
    const { svc } = montar();
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'salida',
          id_guardia: 1,
          id_responsable: 2,
          motivo: 'Me retiro',
        },
        1,
        apoyo,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('un guardia no puede fijar la hora; la pone el servidor', async () => {
    const { svc } = montar();
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'llegada',
          id_guardia: 3,
          id_responsable: 1,
          motivo: 'Llegó tarde',
          fecha_hora_evento: '2026-12-05T08:00',
        },
        1,
        encargado,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('llegada tardía queda marcada, suma al guardia y exige responsable presente', async () => {
    const { svc } = montar();
    const r = await svc.registrar(
      10,
      {
        tipo: 'llegada',
        id_guardia: 3,
        id_responsable: 2,
        motivo: 'Llegó con retraso por transporte',
      },
      1,
      encargado,
    );
    const c = r.guardias.find((x) => x.id_guardia === 3)!;
    expect(c.estado).toBe('presente');
    expect(c.responsables).toEqual(['Beto']);
    expect(r.eventos.at(-1)!.registrado_por_rol).toBe('guardia');
  });

  it('no deja sumar a un guardia que está en el turno de otro responsable', async () => {
    const { svc, ocupados } = montar();
    ocupados.push({
      id_guardia: 3,
      nombre: 'Carla',
      id_turno: 11,
      id_responsable: 4,
      responsable: 'Diego',
    });
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'llegada',
          id_guardia: 3,
          id_responsable: 1,
          motivo: 'Llegó tarde',
        },
        1,
        encargado,
      ),
    ).rejects.toThrow(/ya está en turno con el responsable Diego/);
  });

  it('si se retira el encargado debe quedar otro a cargo y ese responde por el cambio', async () => {
    const { svc, turno } = montar();
    await expect(
      svc.registrar(
        10,
        { tipo: 'salida', id_guardia: 1, motivo: 'Emergencia familiar' },
        1,
        encargado,
      ),
    ).rejects.toThrow(/quién queda a cargo/);
    const r = await svc.registrar(
      10,
      {
        tipo: 'salida',
        id_guardia: 1,
        id_nuevo_encargado: 2,
        motivo: 'Emergencia familiar',
      },
      1,
      encargado,
    );
    expect(turno.id_guardia).toBe(2);
    expect(r.guardias.find((x) => x.id_guardia === 1)!.estado).toBe(
      'se_retiro',
    );
    expect(r.eventos.at(-1)!.responsable).toBe('Beto');
  });

  it('no deja que se retire el único guardia presente', async () => {
    const { svc } = montar();
    await svc.registrar(
      10,
      {
        tipo: 'salida',
        id_guardia: 2,
        id_responsable: 1,
        motivo: 'Cita médica',
      },
      1,
      encargado,
    );
    await expect(
      svc.registrar(
        10,
        {
          tipo: 'salida',
          id_guardia: 1,
          id_nuevo_encargado: 2,
          motivo: 'Me voy ya',
        },
        1,
        encargado,
      ),
    ).rejects.toThrow();
  });

  it('el administrador puede corregir la hora, y queda marcada como corregida', async () => {
    const { svc } = montar();
    const r = await svc.registrar(
      10,
      {
        tipo: 'llegada',
        id_guardia: 3,
        id_responsable: 1,
        motivo: 'Se anota con retraso',
        fecha_hora_evento: '2026-12-05T09:30',
      },
      1,
      admin,
    );
    const e = r.eventos.at(-1)!;
    expect(e.hora_corregida).toBe(true);
    expect(e.registrado_por_rol).toBe('administrador');
    expect(r.guardias.find((x) => x.id_guardia === 3)!.minutos_tarde).toBe(90);
  });
});
