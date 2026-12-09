import { Test, TestingModule } from '@nestjs/testing';
import { TurnosService } from './turnos.service';

describe('TurnosService', () => {
  let service: TurnosService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [TurnosService],
    })
      .useMocker(() => ({})) // dependencias simuladas: la prueba solo verifica que la clase se instancia
      .compile();

    service = module.get<TurnosService>(TurnosService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
