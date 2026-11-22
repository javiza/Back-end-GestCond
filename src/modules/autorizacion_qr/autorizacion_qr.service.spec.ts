import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AutorizacionQRService } from './autorizacion_qr.service';

describe('AutorizacionQRService - aislamiento por condominio', () => {
  const kafka: any = { emit: jest.fn() };
  const repo: any = { findOne: jest.fn(), find: jest.fn(), create: jest.fn((x) => x), save: jest.fn((x) => ({ id: 1, fecha_hora: new Date(), ...x })), update: jest.fn(), query: jest.fn() };
  const usuariosRepo: any = { findOne: jest.fn(async ({ where }) => ({ id: where.id, nombre: 'U' + where.id })) };
  const service = new AutorizacionQRService(repo, usuariosRepo, kafka);
  const guardia = { id: 10, rol: 'guardia', id_guardia: 55 };
  const locatario = { id: 20, rol: 'locatario' };
  const admin = { id: 30, rol: 'administrador' };

  beforeEach(() => { jest.clearAllMocks(); repo.query.mockResolvedValue([{ '?column?': 1 }]); });

  it('validarQR busca el código solo dentro del condominio del guardia', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.validarQR({ codigo_qr: 'QR-B' } as any, guardia, 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne.mock.calls[0][0].where).toEqual({ codigo_qr: 'QR-B', condominio_id: 1 });
  });

  it('validarQR usa el id_guardia del token, ignorando el del body', async () => {
    repo.findOne.mockResolvedValue({ id: 5, codigo_qr: 'QR', nombre_visita: 'V', usuario: { nombre: 'X' } });
    repo.update.mockResolvedValue({ affected: 1 });
    await service.validarQR({ codigo_qr: 'QR', id_guardia: 999 } as any, guardia, 1);
    const evento = kafka.emit.mock.calls[0][1];
    expect(evento.id_guardia).toBe(55);
    expect(evento.condominio_id).toBe(1);
    expect(evento.tipo_visita).toBe('visita'); // el front solo envía codigo_qr
  });

  it('validarQR: el segundo escaneo simultáneo (UPDATE sin filas) se rechaza como ya usado', async () => {
    repo.findOne.mockResolvedValue({ id: 5, codigo_qr: 'QR', nombre_visita: 'V' });
    repo.update.mockResolvedValue({ affected: 0 });
    await expect(service.validarQR({ codigo_qr: 'QR' } as any, guardia, 1)).rejects.toThrow('ya fue utilizado');
    expect(repo.update.mock.calls[0][0]).toEqual({ id: 5, condominio_id: 1, usado: false });
  });

  it('validarQR: un administrador no puede indicar un guardia de otro condominio', async () => {
    repo.query.mockResolvedValue([]);
    await expect(service.validarQR({ codigo_qr: 'QR', id_guardia: 77 } as any, admin, 1)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('crear: un locatario no puede atribuir la autorización a otro usuario', async () => {
    const r: any = await service.crear({ codigo_qr: 'Q', nombre_visita: 'V', id_usuario: 999 } as any, locatario, 1);
    expect(usuariosRepo.findOne.mock.calls[0][0].where.id).toBe(20);
    expect(r.condominio_id).toBe(1);
  });

  it('crear: un administrador no puede usar un usuario de otro condominio', async () => {
    repo.query.mockResolvedValue([]);
    await expect(service.crear({ codigo_qr: 'Q', nombre_visita: 'V', id_usuario: 999 } as any, admin, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('crear: código duplicado responde 409 en vez de error interno', async () => {
    repo.save.mockRejectedValueOnce({ code: '23505' });
    await expect(service.crear({ codigo_qr: 'Q', nombre_visita: 'V' } as any, admin, 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('findAll y findByUsuario filtran por condominio', async () => {
    repo.find.mockResolvedValue([]);
    await service.findAll(4);
    expect(repo.find.mock.calls[0][0].where).toEqual({ condominio_id: 4 });
    await service.findByUsuario(20, 4);
    expect(repo.find.mock.calls[1][0].where).toEqual({ usuario: { id: 20 }, condominio_id: 4 });
  });

  it('findByUsuario de un usuario ajeno al condominio responde 404', async () => {
    repo.query.mockResolvedValue([]);
    await expect(service.findByUsuario(20, 4)).rejects.toBeInstanceOf(NotFoundException);
  });
});
