import { Test, TestingModule } from '@nestjs/testing';
import { AutorizacionQRController } from './autorizacion_qr.controller';
import { AutorizacionQRService } from './autorizacion_qr.service';

describe('AutorizacionQRController', () => {
  let controller: AutorizacionQRController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AutorizacionQRController],
      providers: [AutorizacionQRService],
    })
      .useMocker(() => ({})) // dependencias simuladas: la prueba solo verifica que la clase se instancia
      .compile();

    controller = module.get<AutorizacionQRController>(AutorizacionQRController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
