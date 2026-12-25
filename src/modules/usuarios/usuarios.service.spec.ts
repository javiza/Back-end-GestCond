import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UsuariosService } from './usuarios.service';
import { RolUsuario } from './entities/usuarios.entity';

/** QueryBuilder simulado: registra where/andWhere y devuelve lo configurado. */
function qbMock(resultado: { many?: any[]; one?: any } = {}) {
  const qb: any = {
    wheres: [] as { sql: string; params?: any }[],
    select: jest.fn().mockReturnThis(),
    where: jest.fn(function (this: any, sql: string, params?: any) {
      this.wheres.push({ sql, params });
      return this;
    }),
    andWhere: jest.fn(function (this: any, sql: string, params?: any) {
      this.wheres.push({ sql, params });
      return this;
    }),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(resultado.many ?? []),
    getOne: jest.fn().mockResolvedValue(resultado.one ?? null),
  };
  return qb;
}

function crear(
  opts: { qb?: any; otrosCondominios?: boolean; restantes?: boolean } = {},
) {
  const qb = opts.qb ?? qbMock();
  const usuariosRepo: any = {
    createQueryBuilder: jest.fn().mockReturnValue(qb),
    findOne: jest.fn(),
    save: jest.fn(async (u) => u),
  };
  const guardiasRepo: any = { findOne: jest.fn() };
  const emQuery = jest.fn(async (sql: string) => {
    if (
      sql.includes(
        'SELECT 1 FROM usuario_condominio WHERE usuario_id = $1 AND activo',
      )
    ) {
      return opts.restantes ? [{}] : [];
    }
    return [];
  });
  const em: any = {
    create: jest.fn((_e, data) => ({ id: 50, ...data })),
    save: jest.fn(async (u) => u),
    query: emQuery,
  };
  const dataSource: any = {
    transaction: jest.fn(async (cb) => cb(em)),
    query: jest.fn(async () =>
      opts.otrosCondominios ? [{ '?column?': 1 }] : [],
    ),
  };
  const service = new UsuariosService(usuariosRepo, guardiasRepo, dataSource);
  return { service, qb, usuariosRepo, em, dataSource };
}

describe('UsuariosService (multi-condominio)', () => {
  it('findAll filtra por membresía activa en el condominio (EXISTS) y por usuario activo', async () => {
    const { service, qb } = crear();
    await service.findAll(7);
    const primero = qb.wheres[0];
    expect(primero.sql).toContain('usuario_condominio');
    expect(primero.sql).toContain('uc.condominio_id = :condominioId');
    expect(primero.sql).toContain('uc.activo = TRUE');
    expect(primero.params).toEqual({ condominioId: 7 });
    expect(qb.wheres.some((w: any) => w.sql.includes('u.activo = TRUE'))).toBe(
      true,
    );
  });

  it('findAll nunca selecciona la contraseña', async () => {
    const { service, qb } = crear();
    await service.findAll(7);
    const columnas: string[] = qb.select.mock.calls[0][0];
    expect(columnas).not.toContain('u.password');
  });

  it('findOne responde 404 si el usuario no es de ese condominio', async () => {
    const { service } = crear({ qb: qbMock({ one: null }) });
    await expect(service.findOne(3, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('create guarda el usuario y su membresía en el condominio, descartando la del trigger', async () => {
    const { service, em } = crear();
    const res = await service.create(
      {
        nombre: 'A',
        rut: '1-9',
        email: 'a@a.cl',
        password: 'Abcdef1!',
        rol: RolUsuario.GUARDIA,
      },
      7,
    );
    const sqls = em.query.mock.calls.map((c: any[]) => c[0] as string);
    expect(sqls[0]).toContain('DELETE FROM usuario_condominio');
    expect(em.query.mock.calls[0][1]).toEqual([50, 7]);
    expect(sqls[1]).toContain('INSERT INTO usuario_condominio');
    expect(em.query.mock.calls[1][1]).toEqual([50, 7]);
    expect((res as any).password).toBeUndefined();
  });

  it('create guarda la contraseña con hash, no en claro', async () => {
    const { service, em } = crear();
    await service.create(
      {
        nombre: 'A',
        rut: '1-9',
        email: 'a@a.cl',
        password: 'Abcdef1!',
        rol: RolUsuario.GUARDIA,
      },
      7,
    );
    expect(em.create.mock.calls[0][1].password).not.toBe('Abcdef1!');
  });

  it('update responde 404 si el usuario es de otro condominio', async () => {
    const { service } = crear({ qb: qbMock({ one: null }) });
    await expect(service.update(3, { nombre: 'X' }, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('update prohíbe tocar a un usuario que también está en otro condominio', async () => {
    const { service } = crear({
      qb: qbMock({ one: { id: 3 } }),
      otrosCondominios: true,
    });
    await expect(service.update(3, { nombre: 'X' }, 7)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('update no permite cambiarse el propio rol', async () => {
    const { service, usuariosRepo } = crear({ qb: qbMock({ one: { id: 3 } }) });
    usuariosRepo.findOne.mockResolvedValue({
      id: 3,
      rol: RolUsuario.ADMINISTRADOR,
    });
    await expect(
      service.update(3, { rol: RolUsuario.GUARDIA }, 7, 3),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('remove no permite desactivarse a sí mismo', async () => {
    const { service } = crear({ qb: qbMock({ one: { id: 3 } }) });
    await expect(service.remove(3, 7, 3)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('remove desactiva la membresía y, sin otras, también al usuario', async () => {
    const { service, em } = crear({
      qb: qbMock({ one: { id: 3, activo: true } }),
      restantes: false,
    });
    await service.remove(3, 7, 99);
    const sqls = em.query.mock.calls.map((c: any[]) => c[0] as string);
    expect(sqls[0]).toContain('UPDATE usuario_condominio SET activo = FALSE');
    expect(em.query.mock.calls[0][1]).toEqual([3, 7]);
    expect(
      sqls.some((s: string) =>
        s.includes('UPDATE usuarios SET activo = FALSE'),
      ),
    ).toBe(true);
  });

  it('remove conserva al usuario activo si tiene membresía en otro condominio', async () => {
    const { service, em } = crear({
      qb: qbMock({ one: { id: 3, activo: true } }),
      restantes: true,
    });
    await service.remove(3, 7, 99);
    const sqls = em.query.mock.calls.map((c: any[]) => c[0] as string);
    expect(
      sqls.some((s: string) =>
        s.includes('UPDATE usuarios SET activo = FALSE'),
      ),
    ).toBe(false);
  });

  it('findSelf busca por id sin filtro de condominio (perfil propio)', async () => {
    const { service, usuariosRepo } = crear();
    usuariosRepo.findOne.mockResolvedValue({ id: 5 });
    await service.findSelf(5);
    expect(usuariosRepo.findOne.mock.calls[0][0].where).toEqual({ id: 5 });
  });
});

describe('UsuariosService.create: mismo dueño en otro condominio', () => {
  const dto: any = {
    nombre: 'Ana Dueña',
    rut: '12345678-5',
    email: 'ana@correo.cl',
    password: 'Clave12345!',
    rol: RolUsuario.LOCATARIO,
    id_casa: 9,
  };

  function conExistente(fila: any, yaEnEsteCondominio = false) {
    const ctx = crear();
    ctx.dataSource.query = jest.fn(async (sql: string) => {
      if (sql.includes('FROM usuarios')) return fila ? [fila] : [];
      if (sql.includes('FROM usuario_condominio'))
        return yaEnEsteCondominio ? [{}] : [];
      return [];
    });
    ctx.em.query = jest.fn(async (sql: string) => {
      if (sql.includes('SELECT id, nombre, rut, email FROM usuarios')) {
        return [{ id: 5, nombre: dto.nombre, rut: dto.rut, email: dto.email }];
      }
      if (sql.includes('FROM casas')) return [{}];
      return [];
    });
    ctx.usuariosRepo.findOne.mockResolvedValue({
      id: 5,
      nombre: dto.nombre,
      rut: dto.rut,
      email: dto.email,
    });
    return ctx;
  }
  const fila = {
    id: 5,
    rut: '12345678-5',
    email: 'ana@correo.cl',
    rol: 'locatario',
    activo: true,
  };

  it('reutiliza la cuenta: agrega la membresía sin crear un usuario nuevo ni tocar la clave', async () => {
    const { service, em } = conExistente(fila);
    const res: any = await service.create(dto, 8);
    expect(res.id).toBe(5);
    expect(em.create).not.toHaveBeenCalled();
    const sqls = em.query.mock.calls.map((c: any[]) => c[0] as string);
    expect(sqls.some((s) => s.includes('INSERT INTO usuario_condominio'))).toBe(
      true,
    );
    expect(sqls.some((s) => /UPDATE usuarios\s+SET password/i.test(s))).toBe(
      false,
    );
  });

  it('409 si ya está registrada en este mismo condominio', async () => {
    const { service } = conExistente(fila, true);
    await expect(service.create(dto, 8)).rejects.toMatchObject({ status: 409 });
  });

  it('409 si el correo no coincide con la cuenta del RUT (no se puede tomar una cuenta ajena)', async () => {
    const { service } = conExistente({ ...fila, email: 'otro@correo.cl' });
    await expect(service.create(dto, 8)).rejects.toMatchObject({ status: 409 });
  });

  it('409 si la cuenta existente es administrador o guardia', async () => {
    const { service } = conExistente({ ...fila, rol: 'administrador' });
    await expect(service.create(dto, 8)).rejects.toMatchObject({ status: 409 });
  });
});
