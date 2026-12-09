import { Test, TestingModule } from '@nestjs/testing';
import { RondasService } from './ronda.service';

describe('RondasService', () => {
  let service: RondasService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RondasService],
    })
      .useMocker(() => ({})) // dependencias simuladas: la prueba solo verifica que la clase se instancia
      .compile();

    service = module.get<RondasService>(RondasService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
