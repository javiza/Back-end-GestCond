import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutorizacionQR } from './entities/autorizacion_qr.entity';
import { AutorizacionQRService } from './autorizacion_qr.service';
import { AutorizacionQRController } from './autorizacion_qr.controller';
import { Usuario } from '../usuarios/entities/usuarios.entity';
import { RegistrosIngresosModule } from '../registros-ingreso/registros-ingreso.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([AutorizacionQR, Usuario]),
    RegistrosIngresosModule,
  ],
  controllers: [AutorizacionQRController],
  providers: [AutorizacionQRService],
  exports: [AutorizacionQRService],
})
export class AutorizacionQRModule {}
