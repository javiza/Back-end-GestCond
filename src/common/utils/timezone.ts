// Debe ser el PRIMER import de main.ts: fija la zona horaria antes de que cualquier otro módulo
// (TypeORM, pg, cron, etc.) cree fechas. En producción conviene además definir TZ en el entorno.
process.env.TZ = process.env.TZ || 'America/Santiago';

export {};
