import { of } from 'rxjs';
import { RegistrosIngresosService } from './registros-ingreso.service';
import { Topics } from '../../kafka/topics';

describe('RegistrosIngresosService.publicarIngreso (evento hacia Spark)', () => {
  const registro: any = {
    id: 41,
    condominio_id: 3,
    tipoVisita: 'delivery',
    autorizadoPor: 'Residente',
    lugarDestino: 'Casa 12',
    nombre: 'Juan Pérez',
    rut: '12345678-9',
    patente: null,
    guardia: { id: 5 },
    autorizacionQR: null,
    fechaHoraIngreso: new Date('2026-11-22T20:15:00.000Z'),
  };

  const crear = () => {
    const kafka: any = { emit: jest.fn(() => of(undefined)) };
    const service = new RegistrosIngresosService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      kafka,
    );
    return { service: service as any, kafka };
  };

  it('publica en el tópico INGRESO_REGISTRADO con el condominio_id del registro', () => {
    const { service, kafka } = crear();
    service.publicarIngreso(registro);
    const [topico, evento] = kafka.emit.mock.calls[0];
    expect(topico).toBe(Topics.INGRESO_REGISTRADO);
    expect(evento).toMatchObject({
      id: 41,
      condominio_id: 3,
      tipo_visita: 'delivery',
      fecha_hora_ingreso: '2026-11-22T20:15:00.000Z',
    });
  });

  it('no incluye datos personales (nombre ni RUT)', () => {
    const { service, kafka } = crear();
    service.publicarIngreso(registro);
    const evento = kafka.emit.mock.calls[0][1];
    expect(Object.keys(evento)).not.toEqual(expect.arrayContaining(['nombre']));
    expect(JSON.stringify(evento)).not.toContain('Juan');
    expect(JSON.stringify(evento)).not.toContain('12345678');
  });

  it('si Kafka falla, no propaga el error (el registro ya está guardado)', () => {
    const kafka: any = {
      emit: () => {
        throw new Error('broker caído');
      },
    };
    const service: any = new RegistrosIngresosService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      kafka,
    );
    expect(() => service.publicarIngreso(registro)).not.toThrow();
  });
});
