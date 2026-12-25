/**
 * Prueba de integración contra PostgreSQL REAL (BD desechable ya migrada hasta la 014).
 * Se omite si SENTRI_TEST_DB no está definida, para que `npm test` siga funcionando sin BD:
 *   SENTRI_TEST_DB=1 DB_HOST=localhost DB_USERNAME=postgres DB_PASSWORD=pg DB_DATABASE=sentri_t \
 *   DB_SSL=false npx jest src/modules/acceso/acceso.integration
 * Verifica el flujo completo y, sobre todo, el AISLAMIENTO entre dos condominios.
 */
import { DataSource } from 'typeorm';
import { join } from 'path';
import { AccesoConfigService } from './acceso-config.service';
import { CasaContactosService } from './casa-contactos.service';
import { SolicitudesAccesoService } from './solicitudes-acceso.service';
import { WhatsAppService } from './whatsapp.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Auditoria } from '../auditoria/entities/auditoria.entity';
import { AutorizacionQRService } from '../autorizacion_qr/autorizacion_qr.service';
import { AutorizacionQR } from '../autorizacion_qr/entities/autorizacion_qr.entity';
import { Usuario } from '../usuarios/entities/usuarios.entity';

const describeDb = process.env.SENTRI_TEST_DB ? describe : describe.skip;

class WaFalso extends WhatsAppService {
  enviados: { telefono: string; texto: string; token?: string }[] = [];
  fallar = false;
  contador = 0;
  async enviar(e: any) {
    if (this.fallar) return { ok: false, error: 'proveedor caído' };
    this.enviados.push({
      telefono: e.telefono,
      texto: e.texto,
      token: e.botones?.autorizarId?.split('|')[1],
    });
    return { ok: true, messageId: `wamid.${++this.contador}.${Date.now()}` };
  }
  ultimoToken(tel: string) {
    return [...this.enviados]
      .reverse()
      .find((x) => x.telefono === tel && x.token)?.token as string;
  }
}

describeDb(
  'Contingencia de acceso: flujo y aislamiento entre condominios',
  () => {
    let ds: DataSource;
    let wa: WaFalso;
    let config: AccesoConfigService;
    let contactos: CasaContactosService;
    let svc: SolicitudesAccesoService;
    let qrSvc: AutorizacionQRService;

    const A = 1;
    let B: number;
    const sufijo = Date.now().toString().slice(-6);
    let adminA: any, adminB: any, guardiaA: any, guardiaB: any;
    let casaA: number, casaB: number, idGuardiaA: number, idGuardiaB: number;
    let ownerQrA: number;
    const TEL_A = '+56911110001';
    const TEL_B = '+56922220002';
    const TEL_A2 = '+56933330003';

    const user = (
      id: number,
      rol: string,
      cid: number,
      idGuardia: number | null,
      nombre: string,
    ) =>
      ({
        id,
        rol,
        condominio_id: cid,
        id_guardia: idGuardia,
        nombre,
        email: `${nombre}@x.cl`,
      }) as any;

    /** Vence el paso actual sin esperar de verdad. */
    const vencer = async (id: number) => {
      await ds.query(
        `UPDATE solicitudes_acceso SET paso_iniciado_en = now() - interval '2 hours' WHERE id = $1`,
        [id],
      );
      await svc.procesarVencidas();
    };
    const estado = async (id: number) =>
      (
        await ds.query(`SELECT estado FROM solicitudes_acceso WHERE id = $1`, [
          id,
        ])
      )[0].estado;
    const tipos = async (id: number) =>
      (
        await ds.query(
          `SELECT tipo FROM solicitud_acceso_eventos WHERE id_solicitud = $1 ORDER BY id`,
          [id],
        )
      ).map((x: any) => x.tipo);
    const nueva = (cid: number, u: any, id_casa: number, extra: any = {}) =>
      svc.crear(cid, u, {
        id_casa,
        tipo_visita: 'visita',
        nombre_visita: 'Visita Test',
        ...extra,
      });

    beforeAll(async () => {
      ds = new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST,
        port: +(process.env.DB_PORT || 5432),
        username: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE,
        ssl: false,
        entities: [
          join(__dirname, 'entities/*.ts'),
          join(__dirname, '../**/*.entity.ts'),
        ],
      });
      await ds.initialize();
      wa = new WaFalso();
      const auditoria = new AuditoriaService(ds.getRepository(Auditoria));
      config = new AccesoConfigService(ds, auditoria);
      contactos = new CasaContactosService(ds);
      qrSvc = new AutorizacionQRService(
        ds.getRepository(AutorizacionQR),
        ds.getRepository(Usuario),
        { emit: jest.fn() } as any,
        {
          // Como el servicio real: validar el QR deja guardado el ingreso.
          exigirTurnoActivo: async () => undefined,
          registrarIngresoQr: async (d: any, cid: number) =>
            ds.query(
              `INSERT INTO registros_ingreso (nombre, autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, id_guardia, condominio_id, id_autorizacion_qr)
               VALUES ($1,$2,$3,$4, now(), $5, $6, $7) RETURNING id`,
              [
                d.personas[0].nombre,
                d.autorizadoPor ?? 'QR',
                d.lugarDestino ?? 'No especificado',
                d.tipoVisita,
                d.idGuardia,
                cid,
                d.idAutorizacion,
              ],
            ),
        } as any,
      );
      const registros: any = {
        create: async (dto: any, idGuardia: number, cid: number, opts: any) => {
          expect(opts).toEqual({ viaSolicitud: true });
          const r = await ds.query(
            `INSERT INTO registros_ingreso (nombre, autorizado_por, lugar_destino, tipo_visita, fecha_hora_ingreso, id_guardia, condominio_id, id_autorizacion_qr)
           VALUES ($1,$2,$3,$4, now(), $5, $6, $7) RETURNING id`,
            [
              dto.nombre ?? null,
              dto.autorizado_por,
              dto.lugar_destino,
              dto.tipo_visita,
              idGuardia,
              cid,
              dto.id_autorizacion_qr ?? null,
            ],
          );
          return { id: r[0].id };
        },
      };
      svc = new SolicitudesAccesoService(
        ds,
        config,
        contactos,
        wa,
        registros,
        qrSvc,
      );

      // ── fixtures: condominio B + usuarios, casas, residentes y guardias de A y B ──
      B = (
        await ds.query(
          `INSERT INTO condominios (nombre, slug) VALUES ($1,$2) RETURNING id`,
          [`Condominio B ${sufijo}`, `cond-b-${sufijo}`],
        )
      )[0].id;
      const mkUser = async (
        n: string,
        rol: string,
        cid: number,
        rut: string,
      ) => {
        const u = (
          await ds.query(
            `INSERT INTO usuarios (nombre, rut, email, password, rol) VALUES ($1,$2,$3,'x',$4) RETURNING id`,
            [n + sufijo, rut, `${n}${sufijo}@x.cl`, rol],
          )
        )[0];
        // la alta de usuarios ya los asocia al condominio inicial: se deja solo el pedido
        await ds.query(
          `INSERT INTO usuario_condominio (usuario_id, condominio_id) VALUES ($1,$2)
           ON CONFLICT (usuario_id, condominio_id) DO NOTHING`,
          [u.id, cid],
        );
        await ds.query(
          `DELETE FROM usuario_condominio WHERE usuario_id = $1 AND condominio_id <> $2`,
          [u.id, cid],
        );
        return u.id as number;
      };
      const n = +sufijo;
      const uAdminA = await mkUser('adminA', 'administrador', A, `${n}1-1`);
      const uAdminB = await mkUser('adminB', 'administrador', B, `${n}2-2`);
      const uGuA = await mkUser('guardiaA', 'guardia', A, `${n}3-3`);
      const uGuB = await mkUser('guardiaB', 'guardia', B, `${n}4-4`);
      ownerQrA = await mkUser('ownerA', 'locatario', A, `${n}5-5`);

      casaA = (
        await ds.query(
          `INSERT INTO casas (direccion, condominio_id) VALUES ($1,$2) RETURNING id`,
          [`Calle A ${sufijo.slice(-3)}`, A],
        )
      )[0].id;
      casaB = (
        await ds.query(
          `INSERT INTO casas (direccion, condominio_id) VALUES ($1,$2) RETURNING id`,
          [`Calle B ${sufijo.slice(-3)}`, B],
        )
      )[0].id;
      await ds.query(
        `INSERT INTO residentes (nombre, rut, email, telefono, id_casa, id_usuario, condominio_id) VALUES ('Res A',$1,'ra${sufijo}@x.cl',$2,$3,$4,$5)`,
        [`${n}6-6`, '+56 9 1111 0001', casaA, ownerQrA, A],
      );
      await ds.query(
        `INSERT INTO residentes (nombre, rut, email, telefono, id_casa, condominio_id) VALUES ('Res B',$1,'rb${sufijo}@x.cl',$2,$3,$4)`,
        [`${n}7-7`, TEL_B, casaB, B],
      );
      idGuardiaA = (
        await ds.query(
          `INSERT INTO guardias (nombre, rut, id_usuario, condominio_id) VALUES ('Guardia A',$1,$2,$3) RETURNING id`,
          [`${n}8-8`, uGuA, A],
        )
      )[0].id;
      idGuardiaB = (
        await ds.query(
          `INSERT INTO guardias (nombre, rut, id_usuario, condominio_id) VALUES ('Guardia B',$1,$2,$3) RETURNING id`,
          [`${n}9-9`, uGuB, B],
        )
      )[0].id;
      adminA = user(uAdminA, 'administrador', A, null, 'adminA');
      adminB = user(uAdminB, 'administrador', B, null, 'adminB');
      guardiaA = user(uGuA, 'guardia', A, idGuardiaA, 'guardiaA');
      guardiaB = user(uGuB, 'guardia', B, idGuardiaB, 'guardiaB');
    });

    afterAll(async () => {
      await ds?.destroy();
    });

    // ───────────────────────── aislamiento de configuración ─────────────────────────
    describe('configuración independiente por condominio', () => {
      it('cambiar la regla de A no modifica la de B y queda auditado solo en A', async () => {
        // Deja A en otros valores: sobre una base ya usada no habría nada que cambiar.
        await config.actualizar(A, adminA.id, {
          espera_whatsapp_seg: 60,
          accion_sin_respuesta: 'DENEGAR',
          instrucciones_guardia: 'Valor previo',
          motivo_cambio: 'preparación de la prueba',
        });
        const antesB = await config.obtener(B);
        const nueva = await config.actualizar(A, adminA.id, {
          espera_whatsapp_seg: 30,
          accion_sin_respuesta: 'EXCEPCION_GUARDIA',
          instrucciones_guardia: 'Pedir cédula siempre',
          motivo_cambio: 'Prueba de aislamiento',
        });
        expect(nueva.espera_whatsapp_seg).toBe(30);
        expect(nueva.version).toBeGreaterThan(1);
        const despuesB = await config.obtener(B);
        expect(despuesB).toEqual(antesB);
        expect(despuesB.accion_sin_respuesta).toBe('DENEGAR');

        const histA = await config.historial(A);
        expect(histA[0].detalle.cambios.accion_sin_respuesta.despues).toBe(
          'EXCEPCION_GUARDIA',
        );
        expect(histA[0].detalle.motivo).toBe('Prueba de aislamiento');
        expect(histA[0].id_usuario).toBe(adminA.id);
        expect(await config.historial(B)).toHaveLength(0);
      });

      it('un cambio sin diferencias no sube la versión ni ensucia la auditoría', async () => {
        const v = (await config.obtener(A)).version;
        await config.actualizar(A, adminA.id, {
          espera_whatsapp_seg: 30,
          motivo_cambio: 'sin cambios',
        });
        expect((await config.obtener(A)).version).toBe(v);
      });

      it('el guardia de B no recibe la configuración de A (la consulta lleva su condominio)', async () => {
        expect((await config.obtener(B)).instrucciones_guardia).toBeNull();
        expect((await config.obtener(A)).instrucciones_guardia).toBe(
          'Pedir cédula siempre',
        );
      });
    });

    // ───────────────────────── integridad a nivel de BD ─────────────────────────
    describe('defensas en la base de datos', () => {
      it('un contacto no puede apuntar a una casa de otro condominio', async () => {
        await expect(
          ds.query(
            `INSERT INTO casa_contactos (condominio_id, id_casa, nombre, telefono, rol) VALUES ($1,$2,'X','+56900000001','PRINCIPAL')`,
            [B, casaA],
          ),
        ).rejects.toThrow(/Referencia entre condominios/);
      });

      it('el servicio rechaza guardar un contacto para una casa de otro condominio', async () => {
        await expect(
          contactos.guardar(B, {
            id_casa: casaA,
            nombre: 'Intruso',
            telefono: '+56900000002',
            rol: 'PRINCIPAL',
          }),
        ).rejects.toThrow(/no existe en tu condominio/);
      });

      it('la bitácora es inmutable y no acepta eventos cruzados entre condominios', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await expect(
          ds.query(
            `UPDATE solicitud_acceso_eventos SET motivo = 'manipulado' WHERE id_solicitud = $1`,
            [s.id],
          ),
        ).rejects.toThrow(/inmutable/);
        await expect(
          ds.query(
            `DELETE FROM solicitud_acceso_eventos WHERE id_solicitud = $1`,
            [s.id],
          ),
        ).rejects.toThrow(/inmutable/);
        await expect(
          ds.query(
            `INSERT INTO solicitud_acceso_eventos (condominio_id, id_solicitud, tipo, actor_tipo) VALUES ($1,$2,'X','SISTEMA')`,
            [B, s.id],
          ),
        ).rejects.toThrow(/foreign key|viola/i);
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
      });

      it('solo un responsable principal y un segundo ACTIVOS por casa', async () => {
        await contactos.guardar(A, {
          id_casa: casaA,
          nombre: 'P1',
          telefono: TEL_A,
          rol: 'PRINCIPAL',
        });
        await contactos.guardar(A, {
          id_casa: casaA,
          nombre: 'P2',
          telefono: TEL_A,
          rol: 'PRINCIPAL',
        });
        const activos = (await contactos.listar(A, casaA)).filter(
          (c) => c.rol === 'PRINCIPAL',
        );
        expect(activos).toHaveLength(1);
        expect(activos[0].nombre).toBe('P2');
        await contactos.guardar(A, {
          id_casa: casaA,
          nombre: 'Principal A',
          telefono: TEL_A,
          rol: 'PRINCIPAL',
        });
      });
    });

    // ───────────────────────── aislamiento de solicitudes ─────────────────────────
    describe('solicitudes entre condominios', () => {
      it('no se puede solicitar acceso a una vivienda de otro condominio', async () => {
        await expect(nueva(A, guardiaA, casaB)).rejects.toThrow(
          /no existe en tu condominio/,
        );
      });

      it('guardia y administrador de B no ven ni deciden solicitudes de A', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await expect(svc.vistaGuardia(B, guardiaB, s.id)).rejects.toThrow(
          /no encontrada/,
        );
        await expect(svc.detalle(B, s.id)).rejects.toThrow(/no encontrada/);
        await expect(
          svc.decisionAdmin(B, adminB, s.id, {
            decision: 'AUTORIZAR',
            motivo: 'intento cruzado',
          }),
        ).rejects.toThrow(/no encontrada/);
        await expect(
          svc.denegar(B, guardiaB, s.id, 'intento cruzado 123'),
        ).rejects.toThrow(/no encontrada/);
        await expect(svc.confirmarIngreso(B, guardiaB, s.id)).rejects.toThrow();
        expect(await estado(s.id)).toBe('PENDIENTE');
        expect(
          (await svc.activasGuardia(B, guardiaB)).map((x: any) => x.id),
        ).not.toContain(s.id);
        expect(
          (await svc.historial(B, {})).map((x: any) => x.id),
        ).not.toContain(s.id);
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
      });

      it('una respuesta de WhatsApp con el token de A no afecta a B', async () => {
        await contactos.guardar(B, {
          id_casa: casaB,
          nombre: 'Principal B',
          telefono: TEL_B,
          rol: 'PRINCIPAL',
        });
        const sa = await nueva(A, guardiaA, casaA);
        const sb = await nueva(B, guardiaB, casaB);
        const tokenA = wa.ultimoToken(TEL_A);
        await svc.responderPorToken(tokenA, 'SI', TEL_A);
        expect(await estado(sa.id)).toBe('AUTORIZADA');
        expect(await estado(sb.id)).toBe('PENDIENTE');
        await svc.denegar(A, guardiaA, sa.id, 'Limpieza de la prueba');
        await svc.denegar(B, guardiaB, sb.id, 'Limpieza de la prueba');
      });
    });

    // ───────────────────────── flujo de contingencia ─────────────────────────
    describe('flujo de una visita (condominio A: sin respuesta => excepción del guardia)', () => {
      it('WhatsApp autorizado: el guardia ve el estado y registra el ingreso con trazabilidad', async () => {
        const s = await nueva(A, guardiaA, casaA);
        expect(s.estado).toBe('PENDIENTE');
        expect(s.proxima_accion.codigo).toBe('ESPERAR_WHATSAPP');
        expect(s.responsable_principal?.nombre).toBe('Principal A');
        expect(s.estado_notificacion[0].estado).toBe('ENVIADA');
        expect(s.instrucciones_guardia).toBe('Pedir cédula siempre');
        expect(s.acciones_permitidas).not.toContain('CONFIRMAR_INGRESO');
        await expect(svc.confirmarIngreso(A, guardiaA, s.id)).rejects.toThrow(
          /no está autorizado/,
        );

        // desde otro número: se ignora
        await svc.responderPorToken(
          wa.ultimoToken(TEL_A),
          'SI',
          '+56999999999',
        );
        expect(await estado(s.id)).toBe('PENDIENTE');

        await svc.responderPorToken(wa.ultimoToken(TEL_A), 'SI', TEL_A);
        const v = await svc.vistaGuardia(A, guardiaA, s.id);
        expect(v.estado).toBe('AUTORIZADA');
        expect(v.estado_autorizacion.via).toBe('WHATSAPP');
        expect(v.acciones_permitidas).toContain('CONFIRMAR_INGRESO');

        const fin = await svc.confirmarIngreso(A, guardiaA, s.id);
        expect(fin.estado).toBe('INGRESADA');
        await expect(svc.confirmarIngreso(A, guardiaA, s.id)).rejects.toThrow();
        const ev = await tipos(s.id);
        expect(ev).toEqual(
          expect.arrayContaining([
            'VISITA_REGISTRADA',
            'NOTIFICACION_GENERADA',
            'NOTIFICACION_ENVIADA',
            'AUTORIZACION_RECIBIDA',
            'INGRESO_REGISTRADO',
          ]),
        );
        const reg = (
          await ds.query(
            `SELECT id_registro_ingreso FROM solicitudes_acceso WHERE id=$1`,
            [s.id],
          )
        )[0];
        expect(reg.id_registro_ingreso).not.toBeNull();
      });

      it('la ausencia de respuesta NUNCA autoriza: pasa a llamada, luego a SIN_RESPUESTA', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await vencer(s.id);
        let v = await svc.vistaGuardia(A, guardiaA, s.id);
        expect(v.estado).toBe('PENDIENTE');
        expect(v.proxima_accion.codigo).toBe('LLAMAR');
        expect(v.acciones_permitidas).toContain('REGISTRAR_LLAMADA');

        await svc.registrarLlamada(A, guardiaA, s.id, {
          contacto: 'PRINCIPAL',
          resultado: 'NO_CONTESTO',
        });
        v = await svc.vistaGuardia(A, guardiaA, s.id);
        expect(v.estado).toBe('SIN_RESPUESTA');
        expect(v.acciones_permitidas).not.toContain('CONFIRMAR_INGRESO');
        await expect(svc.confirmarIngreso(A, guardiaA, s.id)).rejects.toThrow(
          /no está autorizado/,
        );
        expect(await tipos(s.id)).toEqual(
          expect.arrayContaining([
            'TIEMPO_ESPERA_AGOTADO',
            'CONTACTO_TELEFONICO',
            'CONTINGENCIA_APLICADA',
          ]),
        );
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
      });

      it('excepción: exige permiso explícito del guardia y motivo; deja registro del actor', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await vencer(s.id);
        await vencer(s.id);
        expect(await estado(s.id)).toBe('SIN_RESPUESTA');

        await expect(
          svc.excepcion(A, guardiaA, s.id, 'Es urgente, lo conozco'),
        ).rejects.toThrow(/permiso/);
        await ds.query(
          `UPDATE guardias SET puede_autorizar_excepciones = TRUE WHERE id = $1`,
          [idGuardiaA],
        );
        const v = await svc.excepcion(
          A,
          guardiaA,
          s.id,
          'Responsable no contesta, visita conocida',
        );
        expect(v.estado).toBe('EXCEPCION');
        const fila = (
          await ds.query(`SELECT * FROM solicitudes_acceso WHERE id=$1`, [s.id])
        )[0];
        expect(fila.decidido_por_usuario_id).toBe(guardiaA.id);
        expect(fila.decision_motivo).toMatch(/visita conocida/);
        expect(fila.decidido_en).not.toBeNull();
        const ex = (await svc.excepciones(A)).map((x: any) => x.id);
        expect(ex).toContain(s.id);
        expect((await svc.excepciones(B)).map((x: any) => x.id)).not.toContain(
          s.id,
        );
        await svc.confirmarIngreso(A, guardiaA, s.id);
        await ds.query(
          `UPDATE guardias SET puede_autorizar_excepciones = FALSE WHERE id = $1`,
          [idGuardiaA],
        );
      });

      it('fallo de WhatsApp: se registra y se pasa de inmediato a la llamada', async () => {
        wa.fallar = true;
        const s = await nueva(A, guardiaA, casaA);
        wa.fallar = false;
        expect(s.proxima_accion.codigo).toBe('LLAMAR');
        expect(s.estado_notificacion[0].estado).toBe('FALLIDA');
        expect(await tipos(s.id)).toContain('NOTIFICACION_FALLIDA');
        await svc.registrarLlamada(A, guardiaA, s.id, {
          contacto: 'PRINCIPAL',
          resultado: 'RECHAZO',
          observacion: 'No espera a nadie',
        });
        expect(await estado(s.id)).toBe('RECHAZADA');
        // la respuesta tardía de WhatsApp no revierte un rechazo
        await svc.responderPorToken(wa.ultimoToken(TEL_A), 'SI', TEL_A);
        expect(await estado(s.id)).toBe('RECHAZADA');
        await expect(svc.confirmarIngreso(A, guardiaA, s.id)).rejects.toThrow();
      });

      it('el guardia no puede registrar una llamada que el procedimiento aún no contempla', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await expect(
          svc.registrarLlamada(A, guardiaA, s.id, {
            contacto: 'PRINCIPAL',
            resultado: 'AUTORIZO',
          }),
        ).rejects.toThrow(/aún no corresponde/);
        await expect(
          svc.registrarLlamada(A, guardiaA, s.id, {
            contacto: 'SEGUNDO',
            resultado: 'AUTORIZO',
          }),
        ).rejects.toThrow();
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
      });

      it('segundo responsable: se contacta cuando el principal no responde', async () => {
        await config.actualizar(A, adminA.id, {
          usa_segundo_responsable: true,
          motivo_cambio: 'Activar segundo',
        });
        await contactos.guardar(A, {
          id_casa: casaA,
          nombre: 'Segundo A',
          telefono: TEL_A2,
          rol: 'SEGUNDO',
        });
        const s = await nueva(A, guardiaA, casaA);
        await vencer(s.id); // WA principal
        await vencer(s.id); // llamada principal
        const v = await svc.vistaGuardia(A, guardiaA, s.id);
        expect(v.estado).toBe('PENDIENTE');
        expect(wa.enviados.some((e) => e.telefono === TEL_A2)).toBe(true);
        expect(await tipos(s.id)).toContain('SEGUNDO_RESPONSABLE_CONTACTADO');
        await svc.responderPorToken(wa.ultimoToken(TEL_A2), 'SI', TEL_A2);
        expect(await estado(s.id)).toBe('AUTORIZADA');
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
        await config.actualizar(A, adminA.id, {
          usa_segundo_responsable: false,
          motivo_cambio: 'Desactivar segundo',
        });
      });

      it('si cambia la configuración, las solicitudes en curso conservan sus reglas', async () => {
        const s = await nueva(A, guardiaA, casaA);
        await config.actualizar(A, adminA.id, {
          accion_sin_respuesta: 'DENEGAR',
          motivo_cambio: 'Cambio a denegar',
        });
        await vencer(s.id);
        await vencer(s.id);
        expect(await estado(s.id)).toBe('SIN_RESPUESTA'); // regla vigente al crearla
        await config.actualizar(A, adminA.id, {
          accion_sin_respuesta: 'EXCEPCION_GUARDIA',
          motivo_cambio: 'Restaurar',
        });
        await svc.denegar(A, guardiaA, s.id, 'Limpieza de la prueba');
      });
    });

    describe('condominio B (por defecto: sin respuesta => denegar)', () => {
      it('deniega automáticamente y no admite excepción', async () => {
        const s = await nueva(B, guardiaB, casaB);
        await vencer(s.id);
        await vencer(s.id);
        expect(await estado(s.id)).toBe('DENEGADA');
        expect(await tipos(s.id)).toEqual(
          expect.arrayContaining([
            'CONTINGENCIA_APLICADA',
            'INGRESO_RECHAZADO',
          ]),
        );
        await expect(
          svc.excepcion(B, guardiaB, s.id, 'Quiero pasar igual'),
        ).rejects.toThrow();
        await expect(svc.confirmarIngreso(B, guardiaB, s.id)).rejects.toThrow(
          /no está autorizado/,
        );
      });

      it('sin ningún medio de contacto: SIN autorización, aplica la contingencia', async () => {
        const casaSin = (
          await ds.query(
            `INSERT INTO casas (direccion, condominio_id) VALUES ($1,$2) RETURNING id`,
            [`Sin contacto ${sufijo.slice(-3)}`, B],
          )
        )[0].id;
        const s = await nueva(B, guardiaB, casaSin);
        expect(s.estado).toBe('DENEGADA');
      });

      it('emergencia no habilitada: se rechaza', async () => {
        await expect(
          nueva(B, guardiaB, casaB, {
            es_emergencia: true,
            motivo_emergencia: 'Ambulancia en la puerta',
          }),
        ).rejects.toThrow(/no tiene habilitado/);
      });
    });

    describe('administrador, emergencia y autorización anticipada', () => {
      it('decisión del administrador queda con su identidad; no puede alterar un rechazo final', async () => {
        const s = await nueva(A, guardiaA, casaA);
        const d = await svc.decisionAdmin(A, adminA, s.id, {
          decision: 'AUTORIZAR',
          motivo: 'Confirmado por teléfono',
        });
        expect(d.estado).toBe('AUTORIZADA');
        expect(d.decidido_por_usuario_id).toBe(adminA.id);
        expect(d.decidido_por_rol).toBe('ADMINISTRADOR');
        await svc.confirmarIngreso(A, guardiaA, s.id);
        await expect(
          svc.decisionAdmin(A, adminA, s.id, {
            decision: 'DENEGAR',
            motivo: 'Ya había ingresado',
          }),
        ).rejects.toThrow(/ya fue resuelta/);
      });

      it('emergencia con ingreso inmediato: exige motivo, alerta al admin y deja registro', async () => {
        await config.actualizar(A, adminA.id, {
          emergencia_habilitada: true,
          emergencia_ingreso_inmediato: true,
          emergencia_instrucciones: 'Abrir portón y avisar a administración',
          motivo_cambio: 'Habilitar emergencias',
        });
        await expect(
          svc.crear(A, guardiaA, {
            id_casa: casaA,
            tipo_visita: 'visita',
            es_emergencia: true,
          }),
        ).rejects.toThrow(/motivo/);
        const v = await nueva(A, guardiaA, casaA, {
          es_emergencia: true,
          motivo_emergencia: 'Ambulancia por paciente',
        });
        expect(v.estado).toBe('EXCEPCION');
        expect(v.protocolo_emergencia?.instrucciones).toMatch(/portón/);
        const d = await svc.detalle(A, v.id);
        expect(d.via_autorizacion).toBe('EMERGENCIA');
        expect(d.alerta_admin).toBe(true);
        expect(d.eventos.map((e: any) => e.tipo)).toEqual(
          expect.arrayContaining(['EMERGENCIA_DECLARADA', 'ALERTA_ADMIN']),
        );
        await config.actualizar(A, adminA.id, {
          emergencia_habilitada: false,
          emergencia_ingreso_inmediato: false,
          motivo_cambio: 'Deshabilitar',
        });
        await svc.cancelar(A, guardiaA, v.id, 'Limpieza de la prueba');
      });

      it('QR anticipado: autoriza y consume el QR; un QR de otro condominio no sirve', async () => {
        const qr = (
          await ds.query(
            `INSERT INTO autorizacion_qr (codigo_qr, nombre_visita, id_usuario, condominio_id) VALUES ($1,'Visita QR',$2,$3) RETURNING id`,
            [`QR-T${sufijo}`, ownerQrA, A],
          )
        )[0];
        // el guardia de B no puede usar el QR de A
        await expect(
          nueva(B, guardiaB, casaB, { codigo_qr: `QR-T${sufijo}` }),
        ).rejects.toThrow(/inválido/);
        const v = await nueva(A, guardiaA, casaA, {
          codigo_qr: `QR-T${sufijo}`,
        });
        expect(v.estado).toBe('AUTORIZADA');
        expect(v.estado_autorizacion.via).toBe('ANTICIPADA_QR');
        expect(
          (
            await ds.query(`SELECT usado FROM autorizacion_qr WHERE id=$1`, [
              qr.id,
            ])
          )[0].usado,
        ).toBe(true);
        expect(await tipos(v.id)).toContain('AUTORIZACION_ANTICIPADA');
        // reutilizar el mismo QR
        await expect(
          nueva(A, guardiaA, casaA, { codigo_qr: `QR-T${sufijo}` }),
        ).rejects.toThrow(/ya fue utilizado/);
        await svc.confirmarIngreso(A, guardiaA, v.id);
        // un solo ingreso: el que se guardó al validar el QR queda ligado a la solicitud
        const [solicitud] = await ds.query(
          `SELECT id_registro_ingreso AS ligado FROM solicitudes_acceso WHERE id = $1`,
          [v.id],
        );
        expect(
          (
            await ds.query(
              `SELECT count(*)::int AS n FROM registros_ingreso WHERE id_autorizacion_qr = $1`,
              [qr.id],
            )
          )[0].n,
        ).toBe(1);
        expect(solicitud.ligado).not.toBeNull();
      });

      it('un QR de la casa A no autoriza el ingreso a otra casa del mismo condominio', async () => {
        const otra = (
          await ds.query(
            `INSERT INTO casas (direccion, condominio_id) VALUES ($1,$2) RETURNING id`,
            [`Otra ${sufijo.slice(-3)}`, A],
          )
        )[0].id;
        await ds.query(
          `INSERT INTO autorizacion_qr (codigo_qr, nombre_visita, id_usuario, condominio_id) VALUES ($1,'Visita QR 2',$2,$3)`,
          [`QR-U${sufijo}`, ownerQrA, A],
        );
        await expect(
          nueva(A, guardiaA, otra, { codigo_qr: `QR-U${sufijo}` }),
        ).rejects.toThrow(/no corresponde a esa vivienda/);
        expect(
          (
            await ds.query(
              `SELECT usado FROM autorizacion_qr WHERE codigo_qr=$1`,
              [`QR-U${sufijo}`],
            )
          )[0].usado,
        ).toBe(false);
      });
    });

    describe('historial del administrador', () => {
      it('lista solo solicitudes de su condominio, con teléfonos enmascarados en el detalle', async () => {
        const hA = await svc.historial(A, {});
        const hB = await svc.historial(B, {});
        expect(hA.length).toBeGreaterThan(0);
        expect(hB.length).toBeGreaterThan(0);
        const idsB = new Set(hB.map((x: any) => x.id));
        expect(hA.some((x: any) => idsB.has(x.id))).toBe(false);
        const det = await svc.detalle(A, hA[0].id);
        for (const n of det.notificaciones) expect(n.telefono).toMatch(/\*/);
        await expect(
          svc.historial(A, { desde: 'no-es-fecha' }),
        ).rejects.toThrow(/fecha válida/);
      });
    });
  },
);
