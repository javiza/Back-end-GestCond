import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RegistroIngreso } from '../registros-ingreso/entities/registro-ingreso.entity';

@Injectable()
export class RegistroIngresosAdminService {
  private readonly logger = new Logger(RegistroIngresosAdminService.name);

  constructor(
    @InjectRepository(RegistroIngreso)
    private readonly repo: Repository<RegistroIngreso>,
  ) {}

  /** Todas las visitas del condominio del administrador autenticado. */
  async listarTodasVisitas(condominioId: number): Promise<RegistroIngreso[]> {
    try {
      return await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['guardia', 'autorizacionQR'],
        order: { fechaHoraIngreso: 'DESC' },
      });
    } catch (error: any) {
      this.logger.error(`Error al listar todas las visitas: ${error?.message}`);
      throw new InternalServerErrorException(
        'Error al listar todas las visitas registradas.',
      );
    }
  }
}
