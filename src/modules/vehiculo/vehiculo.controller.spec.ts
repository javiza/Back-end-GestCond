import { Test, TestingModule } from '@nestjs/testing';
import { VehiculosController } from './vehiculo.controller';
import { VehiculosService } from './vehiculo.service';

describe('VehiculoController', () => {
  let controller: VehiculosController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [VehiculosController],
      providers: [VehiculosService],
    })
      .useMocker(() => ({})) // dependencias simuladas: la prueba solo verifica que la clase se instancia
      .compile();

    controller = module.get<VehiculosController>(VehiculosController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
