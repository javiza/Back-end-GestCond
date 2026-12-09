import { Test, TestingModule } from '@nestjs/testing';
import { TurnosController } from './turnos.controller';
import { TurnosService } from './turnos.service';

describe('TurnosController', () => {
  let controller: TurnosController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TurnosController],
      providers: [TurnosService],
    })
      .useMocker(() => ({})) // dependencias simuladas: la prueba solo verifica que la clase se instancia
      .compile();

    controller = module.get<TurnosController>(TurnosController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
