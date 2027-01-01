import { MigrationInterface, QueryRunner } from 'typeorm';

/** Datos de facturación de cada cliente y boletas/facturas enviadas por correo. */
export class Comprobantes1768000000001 implements MigrationInterface {
  name = 'Comprobantes1768000000001';

  public async up(qr: QueryRunner): Promise<void> {
    await qr.query(`
      CREATE TABLE IF NOT EXISTS datos_facturacion (
        condominio_id int PRIMARY KEY REFERENCES condominios(id) ON DELETE CASCADE,
        rut varchar(12) NOT NULL,
        razon_social varchar(150) NOT NULL,
        giro varchar(150) NOT NULL DEFAULT '',
        direccion varchar(200) NOT NULL,
        comuna varchar(80) NOT NULL,
        email varchar(150) NOT NULL,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    // Sin columna condominio_id ni clave foránea a propósito: los documentos tributarios
    // deben conservarse aunque la comunidad se elimine (la purga borra por condominio_id).
    await qr.query(`
      CREATE TABLE IF NOT EXISTS comprobantes (
        id serial PRIMARY KEY,
        cliente_id int NOT NULL,
        tipo varchar(15) NOT NULL CHECK (tipo IN ('BOLETA','FACTURA','NOTA_CREDITO')),
        folio bigint NOT NULL,
        monto int NOT NULL CHECK (monto > 0),
        rut varchar(12) NOT NULL,
        razon_social varchar(150) NOT NULL,
        email varchar(150) NOT NULL,
        archivo bytea NOT NULL,
        estado varchar(10) NOT NULL DEFAULT 'PENDIENTE'
          CHECK (estado IN ('PENDIENTE','ENVIANDO','ENVIADO','FALLIDO')),
        error varchar(400),
        intentos int NOT NULL DEFAULT 0,
        creado_en timestamptz NOT NULL DEFAULT now(),
        intento_en timestamptz,
        enviado_en timestamptz,
        UNIQUE (tipo, folio)
      )`);
    await qr.query(
      `CREATE INDEX IF NOT EXISTS ix_comprobantes_cliente ON comprobantes (cliente_id, id DESC)`,
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    await qr.query(`DROP TABLE IF EXISTS comprobantes`);
    await qr.query(`DROP TABLE IF EXISTS datos_facturacion`);
  }
}
