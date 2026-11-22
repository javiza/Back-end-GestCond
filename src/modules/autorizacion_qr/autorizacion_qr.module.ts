import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutorizacionQR } from './autorizacion_qr.entity';
import { AutorizacionQRService } from './autorizacion_qr.service';
import { AutorizacionQRController } from './autorizacion_qr.controller';
import { Usuario } from '../usuarios/usuarios.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([AutorizacionQR, Usuario]),
  ],
  controllers: [AutorizacionQRController],
  providers: [AutorizacionQRService],
  exports: [AutorizacionQRService],
})
export class AutorizacionQRModule {}