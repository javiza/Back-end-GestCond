import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { SesionesService } from './sesiones.service';
import { VerificarSesionDto } from './dto/sesiones.dto';

describe('SesionesService', () => {
  const admin = { id: 1, condominio_id: 5 };

  /** DataSource simulado: cada llamada a query() devuelve el siguiente resultado de la cola. */
  const crear = (...respuestas: any[][]) => {
    const cola = [...respuestas];
    const ds: any = {
      query: jest.fn(async () => cola.shift() ?? []),
    };
    return { service: new SesionesService(ds), ds };
  };

  const dto = (
    extra: Partial<VerificarSesionDto> = {},
  ): VerificarSesionDto => ({
    tipo: 'locatario',
    rut: '12.345.678-9',
    email: 'ana@correo.cl',
    ...extra,
  });

  describe('verificar', () => {
    it('sin coincidencias: responde disponible', async () => {
      const { service } = crear([]);
      await expect(service.verificar(admin, dto())).resolves.toEqual({
        disponible: true,
      });
    });

    it('un usuario ajeno que no es reutilizable: 409', async () => {
      const { service } = crear([{ id: 9, reutilizable: false }]);
      await expect(service.verificar(admin, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('un usuario ajeno claramente reutilizable: disponible', async () => {
      const { service } = crear([{ id: 9, reutilizable: true }]);
      await expect(service.verificar(admin, dto())).resolves.toEqual({
        disponible: true,
      });
    });

    it('dos usuarios distintos (uno por RUT, otro por correo): 409 aunque ambos sean reutilizables', async () => {
      const { service } = crear([
        { id: 9, reutilizable: true },
        { id: 10, reutilizable: true },
      ]);
      await expect(service.verificar(admin, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('editando una ficha: su propio usuario no cuenta como conflicto', async () => {
      const { service } = crear(
        [{ id_usuario: 7 }], // usuario vinculado a la ficha
        [{ id: 7, reutilizable: false }], // coincide solo consigo mismo
      );
      await expect(
        service.verificar(admin, dto({ id_residente: 3 })),
      ).resolves.toEqual({ disponible: true });
    });

    it('editando una ficha: su usuario y otro ajeno que no es reutilizable: 409', async () => {
      const { service } = crear(
        [{ id_usuario: 7 }],
        [
          { id: 7, reutilizable: false },
          { id: 9, reutilizable: false },
        ],
      );
      await expect(
        service.verificar(admin, dto({ id_residente: 3 })),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('usa la tabla guardias y el id_guardia cuando el tipo es guardia', async () => {
      const { service, ds } = crear([{ id_usuario: null }], []);
      await service.verificar(admin, dto({ tipo: 'guardia', id_guardia: 4 }));
      const [sqlFicha, paramsFicha] = ds.query.mock.calls[0];
      expect(sqlFicha).toContain('FROM guardias');
      expect(paramsFicha).toEqual([4, 5]);
      const [, paramsBusqueda] = ds.query.mock.calls[1];
      expect(paramsBusqueda[2]).toBe('guardia'); // rol
    });

    it('normaliza el RUT (sin puntos ni espacios, en mayúscula) y no consulta la ficha si no hay id', async () => {
      const { service, ds } = crear([]);
      await service.verificar(admin, dto({ rut: '12.345.678-k' }));
      expect(ds.query).toHaveBeenCalledTimes(1);
      const [, params] = ds.query.mock.calls[0];
      expect(params[0]).toBe('12345678-K');
    });

    it('sin correo: lo envía como null para que solo se compare el RUT', async () => {
      const { service, ds } = crear([]);
      await service.verificar(admin, dto({ email: undefined }));
      const [, params] = ds.query.mock.calls[0];
      expect(params[1]).toBeNull();
    });

    it('un admin sin condominio: 403 y no toca la base', async () => {
      const { service, ds } = crear();
      await expect(
        service.verificar({ id: 1, condominio_id: null }, dto()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(ds.query).not.toHaveBeenCalled();
    });
  });

  describe('cambiarPassword / cambiarEstado', () => {
    it('cambiarPassword guarda un hash, nunca la clave en claro', async () => {
      const { service, ds } = crear([{ id_usuario: 7 }], []);
      await service.cambiarPassword(admin, 'locatario', 3, 'Clave-nueva-1!');
      const [, params] = ds.query.mock.calls[1];
      expect(params[0]).toBe(7);
      expect(params[1]).not.toBe('Clave-nueva-1!');
      expect(bcrypt.compareSync('Clave-nueva-1!', params[1])).toBe(true);
    });

    it('cambiarPassword: la persona sin sesión habilitada da 404', async () => {
      const { service } = crear([]);
      await expect(
        service.cambiarPassword(admin, 'guardia', 3, 'Clave-nueva-1!'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('cambiarEstado devuelve el mensaje según el estado', async () => {
      const a = crear([{ id_usuario: 7 }], []);
      await expect(
        a.service.cambiarEstado(admin, 'locatario', 3, true),
      ).resolves.toEqual({ message: 'Sesión activada.' });

      const b = crear([{ id_usuario: 7 }], []);
      await expect(
        b.service.cambiarEstado(admin, 'locatario', 3, false),
      ).resolves.toEqual({ message: 'Sesión desactivada.' });
    });

    it('la consulta de usuario filtra por condominio del admin', async () => {
      const { service, ds } = crear([{ id_usuario: 7 }], []);
      await service.cambiarEstado(admin, 'guardia', 3, true);
      const [sql, params] = ds.query.mock.calls[0];
      expect(sql).toContain('x.condominio_id = $2');
      expect(params).toEqual([3, 5, 'guardia']);
    });
  });
});
