import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Solo completa datos: los registros de ingreso creados desde un QR antes de este cambio llevaban el
 * vehículo únicamente en la persona principal. Copia patente y tipo del QR a los registros del mismo
 * código que los tengan vacíos. No pisa valores existentes ni cambia el esquema.
 */
export class RegistrosIngresoVehiculoQr1764000000026
  implements MigrationInterface
{
  name = 'RegistrosIngresoVehiculoQr1764000000026';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      UPDATE registros_ingreso r
         SET patente = COALESCE(r.patente, a.patente),
             tipo_vehiculo = COALESCE(r.tipo_vehiculo, a.tipo_vehiculo)
        FROM autorizacion_qr a
       WHERE r.id_autorizacion_qr = a.id
         AND (r.patente IS NULL OR r.tipo_vehiculo IS NULL)
         AND (a.patente IS NOT NULL OR a.tipo_vehiculo IS NOT NULL)
    `);
  }

  public async down(): Promise<void> {
    // Datos completados; no se revierte.
  }
}
