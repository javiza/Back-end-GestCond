import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Residente } from './entities/residente.entity';
import { CreateResidenteDto } from './dto/create-residente.dto';
import { UpdateResidenteDto } from './dto/update-residente.dto';
import { Casa } from '../casas/entities/casa.entity';
import { Usuario } from '../usuarios/entities/usuarios.entity';
import { sincronizarAcceso } from '../usuarios/ficha-sync';

@Injectable()
export class ResidentesService {
  constructor(
    @InjectRepository(Residente)
    private readonly repo: Repository<Residente>,

    @InjectRepository(Casa)
    private readonly casasRepo: Repository<Casa>,

    @InjectRepository(Usuario)
    private readonly usuariosRepo: Repository<Usuario>,
  ) {}

  /** La casa indicada debe ser del mismo condominio (evita enlazar datos entre condominios). */
  private async validarCasa(idCasa: number | undefined, condominioId: number) {
    if (!idCasa) return;
    const casa = await this.casasRepo.findOne({
      where: { id: idCasa, condominio_id: condominioId },
    });
    if (!casa)
      throw new BadRequestException(
        `La casa ${idCasa} no existe en tu condominio`,
      );
  }

  async create(
    dto: CreateResidenteDto,
    condominioId: number,
  ): Promise<Residente> {
    await this.validarCasa(dto.id_casa, condominioId);

    const nuevo = this.repo.create({
      nombre: dto.nombre,
      rut: dto.rut,
      email: dto.email,
      telefono: dto.telefono,
      activo: dto.activo ?? true,
      es_dueno: dto.es_dueno ?? false,
      condominio_id: condominioId,
      casa: dto.id_casa ? { id: dto.id_casa } : undefined,
      usuario: dto.id_usuario ? { id: dto.id_usuario } : undefined,
    });

    try {
      return await this.repo.save(nuevo);
    } catch (error) {
      return this.traducirErrorBd(error);
    }
  }

  private traducirErrorBd(error: any): never {
    if (error?.code === '23505') {
      throw new ConflictException('El RUT o correo ya están registrados');
    }
    throw error;
  }

  async findAll(condominioId: number): Promise<Residente[]> {
    return this.repo.find({
      where: { condominio_id: condominioId },
      relations: ['casa', 'usuario'],
      order: { id: 'ASC' },
    });
  }

  async findOne(id: number, condominioId: number): Promise<Residente> {
    const residente = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['casa', 'usuario'],
    });

    if (!residente) {
      throw new NotFoundException(`Residente con ID ${id} no encontrado`);
    }

    return residente;
  }

  async update(
    id: number,
    dto: UpdateResidenteDto,
    condominioId: number,
  ): Promise<Residente> {
    const residente = await this.findOne(id, condominioId);
    await this.validarCasa(dto.id_casa, condominioId);
    const estabaInactivo = residente.activo === false;

    const { id_casa, id_usuario, ...campos } = dto;
    Object.assign(residente, {
      ...campos,
      // sin el campo se conserva; null o vacío lo borra
      telefono:
        dto.telefono === undefined ? residente.telefono : dto.telefono || null,
      casa: id_casa ? ({ id: id_casa } as Casa) : residente.casa,
      usuario: id_usuario ? ({ id: id_usuario } as Usuario) : residente.usuario,
    });
    if (residente.es_dueno && !residente.casa) {
      throw new BadRequestException(
        'El dueño debe estar asociado a una casa existente',
      );
    }

    // La ficha y su acceso a la app cambian juntos, o no cambia ninguno
    try {
      await this.repo.manager.transaction(async (em) => {
        await em.save(residente);
        await sincronizarAcceso(
          em,
          'locatario',
          residente,
          condominioId,
          estabaInactivo && residente.activo,
        );
      });
    } catch (error) {
      this.traducirErrorBd(error);
    }
    return await this.findOne(id, condominioId);
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const residente = await this.findOne(id, condominioId);
    await this.repo.manager.transaction(async (em) => {
      // Primero se quita su acceso (mientras la ficha aún lo vincula) y luego se elimina
      await sincronizarAcceso(
        em,
        'locatario',
        { ...residente, activo: false },
        condominioId,
      );
      await em.remove(residente);
    });
  }
}
