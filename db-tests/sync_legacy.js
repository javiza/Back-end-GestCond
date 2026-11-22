// Crea en una BD vacía el esquema "actual" (pre-migración) desde las entidades compiladas (dist/).
require('reflect-metadata');
const path = require('path');
const { DataSource } = require('typeorm');
(async () => {
  const ds = new DataSource({
    type: 'postgres', host: process.env.PGHOST, port: +(process.env.PGPORT || 5432),
    username: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.argv[2],
    entities: [path.join(__dirname, '../dist/modules/**/*.entity.js')], synchronize: true,
  });
  await ds.initialize(); await ds.destroy();
})().catch((e) => { console.error(e); process.exit(1); });
