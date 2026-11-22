import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Residente } from './residente.entity';
import { CreateResidenteDto } from './dto/create-residente.dto';
import { UpdateResidenteDto } from './dto/update-residente.dto';
import { Casa } from '../casas/casa.entity';
import { Usuario } from '../usuarios/usuarios.entity';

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
    const casa = await this.casasRepo.findOne({ where: { id: idCasa, condominio_id: condominioId } });
    if (!casa) throw new BadRequestException(`La casa ${idCasa} no existe en tu condominio`);
  }

  async create(dto: CreateResidenteDto, condominioId: number): Promise<Residente> {
    await this.validarCasa(dto.id_casa, condominioId);

    const nuevo = this.repo.create({
      nombre: dto.nombre,
      rut: dto.rut,
      email: dto.email,
      telefono: dto.telefono,
      activo: dto.activo ?? true,
      condominio_id: condominioId,
      casa: dto.id_casa ? ({ id: dto.id_casa } as Casa) : undefined,
      usuario: dto.id_usuario ? ({ id: dto.id_usuario } as Usuario) : undefined,
    });

    return await this.repo.save(nuevo);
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

  async update(id: number, dto: UpdateResidenteDto, condominioId: number): Promise<Residente> {
    const residente = await this.findOne(id, condominioId);
    await this.validarCasa(dto.id_casa, condominioId);

    const { id_casa, id_usuario, ...campos } = dto;
    Object.assign(residente, {
      ...campos,
      telefono: dto.telefono ?? residente.telefono,
      casa: id_casa ? ({ id: id_casa } as Casa) : residente.casa,
      usuario: id_usuario ? ({ id: id_usuario } as Usuario) : residente.usuario,
    });

    return await this.repo.save(residente);
  }

  async remove(id: number, condominioId: number): Promise<void> {
    const residente = await this.findOne(id, condominioId);
    await this.repo.remove(residente);
  }
}
