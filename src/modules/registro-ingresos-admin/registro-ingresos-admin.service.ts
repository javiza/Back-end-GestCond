import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RegistroIngreso } from '../registros-ingreso/entities/registro-ingreso.entity';
import { conPorteria } from '../registros-ingreso/porteria.util';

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
      const registros = await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['guardia', 'autorizacionQR'],
        order: { fechaHoraIngreso: 'DESC' },
      });
      return await conPorteria(this.repo, registros, condominioId);
    } catch (error: any) {
      this.logger.error(`Error al listar todas las visitas: ${error?.message}`);
      throw new InternalServerErrorException(
        'Error al listar todas las visitas registradas.',
      );
    }
  }
}
