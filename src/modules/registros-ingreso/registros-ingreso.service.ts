import { Inject, Injectable, Logger, NotFoundException, InternalServerErrorException, BadRequestException, HttpException, OnModuleInit } from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { RegistroIngreso } from './registro-ingreso.entity';
import { CreateRegistroIngresoDto } from './dto/create-registro_ingreso.dto';
import { UpdateRegistroIngresoDto } from './dto/update-registro-ingreso.dto';
import { Guardia } from '../guardias/guardia.entity';
import { Turno } from '../turnos/turno.entity';
import { RegistrosGateway } from './registros.gateway';
import { KAFKA_SERVICE } from '../../kafka/kafka.module';
import { Topics } from '../../kafka/topics';

@Injectable()
export class RegistrosIngresosService implements OnModuleInit {
  private readonly logger = new Logger(RegistrosIngresosService.name);

  constructor(
    @InjectRepository(RegistroIngreso)
    private readonly repo: Repository<RegistroIngreso>,

    @InjectRepository(Guardia)
    private readonly guardiasRepo: Repository<Guardia>,

    @InjectRepository(Turno)
    private readonly turnosRepo: Repository<Turno>,

    private readonly gateway: RegistrosGateway, 

    @Inject(KAFKA_SERVICE)
    private readonly kafka: ClientKafka,
  ) {}

  // Publica el ingreso para que Spark lo agregue en tiempo real.
  // Sin datos personales (nombre/RUT): el análisis solo necesita tipo de visita, hora y condominio.
  // condominio_id es obligatorio: Spark agrupa por condominio y descarta los eventos que no lo traen.
  // Si Kafka falla, el registro ya está guardado: solo se deja una advertencia en el log.
  private publicarIngreso(r: RegistroIngreso) {
    try {
      this.kafka
        .emit(Topics.INGRESO_REGISTRADO, {
          id: r.id,
          condominio_id: r.condominio_id,
          tipo_visita: r.tipoVisita,
          autorizado_por: r.autorizadoPor,
          lugar_destino: r.lugarDestino,
          patente: r.patente ?? null,
          tipo_vehiculo: r.tipoVehiculo ?? null,
          id_guardia: r.guardia?.id ?? null,
          id_autorizacion_qr: r.autorizacionQR?.id ?? null,
          fecha_hora_ingreso: new Date(r.fechaHoraIngreso).toISOString(),
        })
        .subscribe({
          error: (e) => this.logger.warn(`No se pudo publicar INGRESO_REGISTRADO (id=${r.id}): ${e?.message}`),
        });
    } catch (e: any) {
      this.logger.warn(`No se pudo publicar INGRESO_REGISTRADO (id=${r.id}): ${e?.message}`);
    }
  }

  onModuleInit() {
    setInterval(() => {
      this.verificarDeliveriesPendientes().catch((e) =>
        this.logger.error(`Error verificando deliveries pendientes: ${e?.message}`),
      );
    }, 60000);
  }

  async verificarDeliveriesPendientes() {
    const registros = await this.repo.find({
      where: { tipoVisita: 'delivery', alertaDelivery: false, fechaHoraSalida: IsNull() }
    });

    for (const r of registros) {
      const minutos = (Date.now() - new Date(r.fechaHoraIngreso).getTime()) / 1000 / 60;
      if (minutos >= 20) {
        r.alertaDelivery = true;
        await this.repo.save(r);
        this.gateway.emitirAlertaDelivery(r);
      }
    }
  }

  async findAll(condominioId: number): Promise<RegistroIngreso[]> {
    try {
      return await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['autorizacionQR', 'guardia'],
        order: { fechaHoraIngreso: 'DESC' },
      });
    } catch (error) {
      throw new InternalServerErrorException('Error al obtener los registros de ingreso.');
    }
  }

  async findOne(id: number, condominioId: number): Promise<RegistroIngreso> {
    const registro = await this.repo.findOne({
      where: { id, condominio_id: condominioId },
      relations: ['autorizacionQR', 'guardia'],
    });

    if (!registro) throw new NotFoundException(`Registro con ID ${id} no encontrado.`);
    return registro;
  }

  async create(dto: CreateRegistroIngresoDto, idGuardia: number | null, condominioId: number): Promise<RegistroIngreso> {
    if (!idGuardia) {
      throw new BadRequestException('El usuario autenticado no está asociado a un guardia.');
    }
    try {
      const turnoActivo = await this.turnosRepo.findOne({
        // Turno abierto del guardia autenticado (no el último de toda la BD).
        where: { observacion_termino: IsNull(), id_guardia: idGuardia, condominio_id: condominioId },
        relations: ['guardia'],
        order: { fecha_hora_inicio: 'DESC' },
      });

      if (!turnoActivo || !turnoActivo.guardia) {
        throw new BadRequestException('No hay un turno activo para registrar ingresos.');
      }

      const { guardia } = turnoActivo;

      const fechaChile = new Date(
        new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T')
      );

      let rutLimpio: string | null = null;
      if (dto.rut) {
        rutLimpio = dto.rut.replace(/\./g, '').replace(/[^0-9kK-]/g, '').toUpperCase();
        if (!/^[0-9]{7,8}-[0-9K]$/.test(rutLimpio)) rutLimpio = null;
      }

      const nuevo = this.repo.create({
        nombre: dto.nombre?.trim() || null,
        rut: rutLimpio,
        patente: dto.patente?.trim() || null,
        tipoVehiculo: dto.tipo_vehiculo?.trim() || null,
        autorizadoPor: dto.autorizado_por.trim(),
        lugarDestino: dto.lugar_destino.trim(),
        tipoVisita: dto.tipo_visita,
        fechaHoraIngreso: fechaChile,
        alertaDelivery: false,
        alertaLeida: false,
        condominio_id: condominioId,
        guardia,
        autorizacionQR: dto.id_autorizacion_qr ? ({ id: dto.id_autorizacion_qr } as any) : null,
      });

      const guardado = await this.repo.save(nuevo);

      const registro = await this.repo.findOne({
        where: { id: guardado.id },
        relations: ['guardia', 'autorizacionQR'],
      });

      if (!registro) throw new NotFoundException('No se pudo recuperar el registro recién creado');

      this.gateway.emitirNuevoRegistro(registro);
      this.publicarIngreso(registro);

      return registro;

    } catch (error: any) {
      // Los errores HTTP esperados (400, 404...) se devuelven tal cual; antes todo se convertía en 500.
      if (error instanceof HttpException) throw error;
      this.logger.error(error?.message, error?.stack);
      throw new InternalServerErrorException('Error interno del servidor');
    }
  }

  async update(id: number, dto: UpdateRegistroIngresoDto, condominioId: number): Promise<RegistroIngreso> {
    const registro = await this.findOne(id, condominioId);
    // Solo campos editables: no se permite mover un registro de condominio ni cambiar su guardia.
    if (dto.nombre !== undefined) registro.nombre = dto.nombre?.trim() || null;
    if (dto.patente !== undefined) registro.patente = dto.patente?.trim() || null;
    if (dto.tipo_vehiculo !== undefined) registro.tipoVehiculo = dto.tipo_vehiculo?.trim() || null;
    if (dto.autorizado_por !== undefined) registro.autorizadoPor = dto.autorizado_por.trim();
    if (dto.lugar_destino !== undefined) registro.lugarDestino = dto.lugar_destino.trim();
    if (dto.fecha_hora_salida !== undefined) registro.fechaHoraSalida = dto.fecha_hora_salida;
    return this.repo.save(registro);
  }

  async registrarSalida(id: number, condominioId: number): Promise<RegistroIngreso> {
  const registro = await this.findOne(id, condominioId);

  registro.fechaHoraSalida = new Date();
  const guardado = await this.repo.save(registro);

  //  Enviar actualización a front para detener el cronómetro
  this.gateway.emitirAlertaDelivery(guardado);

  return guardado;
}


  async remove(id: number, condominioId: number): Promise<RegistroIngreso> {
    const registro = await this.findOne(id, condominioId);
    return this.repo.remove(registro);
  }

  async listarTodasVisitas(condominioId: number): Promise<RegistroIngreso[]> {
    try {
      return await this.repo.find({
        where: { condominio_id: condominioId },
        relations: ['guardia', 'autorizacionQR'],
        order: { fechaHoraIngreso: 'DESC' },
      });
    } catch (error) {
      throw new InternalServerErrorException('Error al listar todas las visitas registradas.');
    }
  }

  async marcarAlertaLeida(id: number, condominioId: number) {
    const registro = await this.findOne(id, condominioId);
    registro.alertaLeida = true;
    return this.repo.save(registro);
  }

  async obtenerDeliveriesLargos(condominioId: number): Promise<RegistroIngreso[]> {
   return this.repo.find({
  where: {
    condominio_id: condominioId,
    tipoVisita: 'delivery',
    alertaDelivery: true,
    alertaLeida: false,
  },
  order: { fechaHoraIngreso: 'DESC' }
});

  }
}
