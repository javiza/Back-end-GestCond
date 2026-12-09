import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * El acceso de locatarios/guardias pasó de "tickets con código" a una casilla de habilitación
 * en el registro (el administrador define la contraseña). Se elimina la tabla del paso anterior.
 */
export class QuitarTicketsSesion1764000000011 implements MigrationInterface {
  name = 'QuitarTicketsSesion1764000000011';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS tickets_sesion`);
  }

  public async down(): Promise<void> {
    // No se recrea: la tabla ya no forma parte del diseño (ver migración 1764000000010).
  }
}
