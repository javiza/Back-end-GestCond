import { Controller, Logger } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { Topics } from '../../kafka/topics';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RegistroIngreso } from './entities/registro-ingreso.entity';

@Controller()
export class RegistrosConsumer {
  private readonly logger = new Logger(RegistrosConsumer.name);

  constructor(
    @InjectRepository(RegistroIngreso)
    private readonly repo: Repository<RegistroIngreso>,
  ) {}

  // Evento: autorización validada desde Kafka
  @MessagePattern(Topics.AUTORIZACION_VALIDADA)
  async handleAutorizacionValidada(@Payload() message: any) {
    const data = message?.value ?? message;

    try {
      const idGuardia = Number(data.id_guardia);
      if (!idGuardia) {
        this.logger.warn(
          'Evento AUTORIZACION_VALIDADA sin id_guardia: se descarta.',
        );
        return;
      }
      // El condominio se toma del guardia: nunca de un valor por defecto.
      const filas = await this.repo.query(
        'SELECT condominio_id FROM guardias WHERE id = $1',
        [idGuardia],
      );
      const condominioId = filas?.[0]?.condominio_id;
      if (!condominioId) {
        this.logger.warn(`Evento descartado: guardia ${idGuardia} no existe.`);
        return;
      }

      const entidad = this.repo.create({
        condominio_id: condominioId,
        nombre: data.nombre?.trim() || null,
        rut: data.rut
          ? data.rut
              .replace(/\./g, '')
              .replace(/[^0-9kK-]/g, '')
              .toUpperCase()
          : null,
        patente: data.patente?.trim() || null,
        tipoVehiculo: data.tipo_vehiculo?.trim() || null,
        autorizadoPor: data.autorizado_por?.trim() || 'Desconocido',
        lugarDestino: data.lugar_destino?.trim() || 'No especificado',
        tipoVisita: data.tipo_visita || 'visita',
        fechaHoraIngreso: data.fecha_hora_ingreso
          ? new Date(data.fecha_hora_ingreso)
          : new Date(),

        // FK hacia guardias (tu tabla usa id_guardia)
        guardia: { id: idGuardia },

        // Asociación con autorización QR (si aplica)
        autorizacionQR: data.id_autorizacion_qr
          ? { id: Number(data.id_autorizacion_qr) }
          : null,
      });

      // Las demás personas que llegan en el mismo vehículo entran juntas: un registro por persona
      // (con el mismo destino, autorizante y hora). El vehículo queda solo en el registro principal
      // para no contarlo varias veces. Se guardan todos juntos: o entran todos o ninguno.
      const acompanantes: { nombre?: string; rut?: string | null }[] =
        Array.isArray(data.acompanantes) ? data.acompanantes : [];
      const extras = acompanantes
        .filter((a) => a?.nombre?.trim())
        .map((a) =>
          this.repo.create({
            condominio_id: condominioId,
            nombre: a.nombre!.trim(),
            rut: a.rut
              ? a.rut
                  .replace(/\./g, '')
                  .replace(/[^0-9kK-]/g, '')
                  .toUpperCase()
              : null,
            patente: null,
            tipoVehiculo: null,
            autorizadoPor: entidad.autorizadoPor,
            lugarDestino: entidad.lugarDestino,
            tipoVisita: entidad.tipoVisita,
            fechaHoraIngreso: entidad.fechaHoraIngreso,
            guardia: entidad.guardia,
            autorizacionQR: entidad.autorizacionQR,
          }),
        );

      const saved = extras.length
        ? (await this.repo.save([entidad, ...extras]))[0]
        : await this.repo.save(entidad);

      this.logger.log(
        `Ingreso registrado correctamente (id=${saved.id}${extras.length ? `, +${extras.length} acompañante(s)` : ''}) por evento AUTORIZACION_VALIDADA (guardia_id=${data.id_guardia || 'N/A'})`,
      );

      // this.kafka.emit(Topics.INGRESO_REGISTRADO, { id_registro: saved.id });
    } catch (e) {
      this.logger.error(`Error insertando registro: ${e?.message}`);
    }
  }

  // Evento: autorización rechazada
  @MessagePattern(Topics.AUTORIZACION_RECHAZADA)
  handleAutorizacionRechazada(@Payload() message: any) {
    const data = message?.value ?? message;
    this.logger.warn(
      `QR rechazado: ${data.codigo_qr} — motivo: ${data.motivo || 'No especificado'}`,
    );
  }
}
