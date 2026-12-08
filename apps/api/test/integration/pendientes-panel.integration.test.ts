import { randomUUID } from 'node:crypto';
import type { PendientePanel, TipoPendientePanel } from '@booster-ai/shared-schemas';
import { TIPOS_PENDIENTE_PANEL } from '@booster-ai/shared-schemas';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import {
  armarAnalisisCombustible,
  guardarAnalisisCombustible,
} from '../../src/services/analisis-combustible.js';
import { pendientesPanel } from '../../src/services/pendientes-panel.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/frente10-panel-pendientes` criterio 1, contra Postgres real: cada
 * tipo de pendiente cuenta lo que espera a alguien de Booster y dice desde
 * cuándo espera el más antiguo; lo ya atendido no cuenta.
 *
 * La base es compartida con las demás pruebas de integración, así que cada
 * caso mide la diferencia entre antes y después de sembrar. Las fechas
 * sembradas son anteriores a cualquier otra (año 2001), para que `desde` sea
 * exactamente la sembrada.
 */
const DIA = 86_400_000;
const AHORA = new Date('2026-12-07T15:00:00.000Z');
const ANTIGUA = new Date('2001-03-04T10:00:00.000Z');
const MAS_ANTIGUA = new Date('2001-02-03T10:00:00.000Z');

describe('integration: pendientes del panel de administración', () => {
  let handle: TestDbHandle;
  let planId: string;

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  const leer = async (ahora: Date = AHORA) => {
    const { pendientes } = await pendientesPanel({ db: handle.db, ahora });
    return (tipo: TipoPendientePanel): PendientePanel =>
      uno(pendientes.filter((p) => p.tipo === tipo));
  };

  async function crearEmpresa() {
    const s = randomUUID().slice(0, 8);
    return uno(
      await handle.db
        .insert(schema.empresas)
        .values({
          legalName: `Pendientes ${s}`,
          rut: rutAleatorio(),
          contactEmail: `p-${s}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Coquimbo',
          addressRegion: 'IV',
          isTransportista: true,
          isGeneradorCarga: true,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id }),
    );
  }

  const imei = () => `35${Math.floor(Math.random() * 1e13)}`.padEnd(15, '0').slice(0, 15);

  async function crearCamion(
    empresaId: string,
    extra: Partial<typeof schema.vehicles.$inferInsert> = {},
  ) {
    return uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          unitType: 'camion_rigido',
          capacityKg: 10_000,
          ...extra,
        })
        .returning({ id: schema.vehicles.id }),
    );
  }

  async function crearUsuario(extra: Partial<typeof schema.users.$inferInsert> = {}) {
    const s = randomUUID().slice(0, 8);
    return uno(
      await handle.db
        .insert(schema.users)
        .values({
          firebaseUid: `fb-pend-${s}`,
          email: `pend-${s}@test.invalid`,
          fullName: 'Persona',
          rut: rutAleatorio(),
          ...extra,
        })
        .returning({ id: schema.users.id }),
    );
  }

  async function guardarAnalisis(
    empresaId: string,
    vehiculoId: string,
    fuente: 'ninguna' | 'contador',
    dejoDeEnviarEn: Date | null,
  ) {
    const ahora = new Date();
    await guardarAnalisisCombustible(handle.db, {
      vehiculoId,
      empresaId,
      analisis: armarAnalisisCombustible({
        puntos: [],
        capacidadDeclaradaL: 560,
        fuenteCombustibleCan: '83',
        deteccion: {
          fuente,
          lecturas_recientes: 500,
          en_movimiento: true,
          dejo_de_enviar_en: dejoDeEnviarEn ? dejoDeEnviarEn.toISOString() : null,
          contador: {
            detectado: fuente === 'contador',
            porcentaje_recientes: fuente === 'contador' ? 100 : 0,
            ultima_lectura_en: null,
            avance_l: fuente === 'contador' ? 300 : null,
          },
          nivel: {
            detectado: false,
            porcentaje_recientes: 0,
            ultima_lectura_en: null,
            valores_distintos: 0,
          },
        },
        cargas: [],
        desde: new Date(ahora.getTime() - 30 * DIA),
        hasta: ahora,
        ahora,
      }),
    });
  }

  beforeAll(async () => {
    handle = createTestDb();
    const [plan] = await handle.db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: 'Plan',
        description: 'fixture',
        monthlyPriceClp: 0,
        features: {},
      })
      .onConflictDoNothing({ target: schema.plans.slug })
      .returning({ id: schema.plans.id });
    planId =
      plan?.id ??
      uno(await handle.db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).id;
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('siempre devuelve los siete tipos, en orden', async () => {
    const { pendientes, calculado_en } = await pendientesPanel({ db: handle.db, ahora: AHORA });
    expect(pendientes.map((p) => p.tipo)).toEqual([...TIPOS_PENDIENTE_PANEL]);
    expect(calculado_en).toBe(AHORA.toISOString());
  });

  test('solicitudes de acceso: cuenta las que esperan respuesta, desde la más antigua', async () => {
    const antes = (await leer())('solicitudes_acceso');
    const s = randomUUID().slice(0, 8);
    await handle.db.insert(schema.solicitudesRegistro).values([
      { email: `pend-a-${s}@test.invalid`, nombreCompleto: 'Ana', solicitadoEn: ANTIGUA },
      { email: `pend-b-${s}@test.invalid`, nombreCompleto: 'Beto', solicitadoEn: MAS_ANTIGUA },
      {
        email: `pend-c-${s}@test.invalid`,
        nombreCompleto: 'Ya aprobada',
        solicitadoEn: new Date('2000-01-01T00:00:00Z'),
        estado: 'aprobado',
        aprobadoPor: 'admin@boosterchile.com',
        aprobadoEn: ANTIGUA,
      },
    ]);
    const despues = (await leer())('solicitudes_acceso');
    expect(despues.cantidad - antes.cantidad).toBe(2);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
    expect(despues.vence_en).toBeNull();
  });

  test('invitaciones por vencer: sin usar y con vencimiento dentro de 7 días', async () => {
    // Un reloj propio y lejano: ninguna otra prueba siembra vencimientos ahí.
    const ahora = new Date('2031-05-10T12:00:00.000Z');
    const en = (dias: number) => new Date(ahora.getTime() + dias * DIA);
    const antes = (await leer(ahora))('invitaciones_por_vencer');
    expect(antes.cantidad).toBe(0);
    expect(antes.vence_en).toBeNull();
    expect(antes.origen_proximo).toBeNull();

    const s = randomUUID().slice(0, 8);
    const emisor = await crearUsuario();
    await handle.db.insert(schema.solicitudesRegistro).values([
      // Enlace de alta aprobado y sin usar, vence en 2 días.
      {
        email: `pend-e1-${s}@test.invalid`,
        nombreCompleto: 'Enlace vigente',
        estado: 'aprobado',
        aprobadoPor: 'admin@boosterchile.com',
        aprobadoEn: ahora,
        tokenHash: `hash-${randomUUID()}`,
        expiraEn: en(2),
      },
      // Ya usado: no cuenta.
      {
        email: `pend-e2-${s}@test.invalid`,
        nombreCompleto: 'Enlace usado',
        estado: 'aprobado',
        aprobadoPor: 'admin@boosterchile.com',
        aprobadoEn: ahora,
        tokenHash: `hash-${randomUUID()}`,
        expiraEn: en(2),
        consumidoEn: ahora,
      },
      // Ya vencido: no cuenta.
      {
        email: `pend-e3-${s}@test.invalid`,
        nombreCompleto: 'Enlace vencido',
        estado: 'aprobado',
        aprobadoPor: 'admin@boosterchile.com',
        aprobadoEn: ahora,
        tokenHash: `hash-${randomUUID()}`,
        expiraEn: en(-1),
      },
    ]);
    // Código de activación de personal de Booster, vence en 1 día: el más próximo.
    await crearUsuario({
      isPlatformAdmin: true,
      activationPinHash: 'hash',
      activacionVenceEn: en(1),
    });
    // Código de una empresa que vence en 5 días.
    await crearUsuario({ activationPinHash: 'hash', activacionVenceEn: en(5) });
    // Código que vence en más de 7 días, y uno sin vencimiento: no cuentan.
    await crearUsuario({ activationPinHash: 'hash', activacionVenceEn: en(20) });
    await crearUsuario({ activationPinHash: 'hash', activacionVenceEn: null });
    const organizacion = uno(
      await handle.db
        .insert(schema.organizacionesStakeholder)
        .values({ nombreLegal: `Observatorio ${s}`, tipo: 'observatorio_academico' })
        .returning({ id: schema.organizacionesStakeholder.id }),
    );
    await handle.db.insert(schema.invitacionesCorreoCuenta).values([
      {
        email: `pend-i1-${s}@test.invalid`,
        tipo: 'stakeholder',
        tokenHash: `hash-${randomUUID()}`,
        expiraEn: en(6),
        emitidoPorUsuarioId: emisor.id,
        organizacionStakeholderId: organizacion.id,
      },
      {
        email: `pend-i2-${s}@test.invalid`,
        tipo: 'personal_booster',
        tokenHash: `hash-${randomUUID()}`,
        expiraEn: en(3),
        consumidoEn: ahora,
        emitidoPorUsuarioId: emisor.id,
      },
    ]);

    const despues = (await leer(ahora))('invitaciones_por_vencer');
    expect(despues.cantidad).toBe(4);
    expect(despues.vence_en).toBe(en(1).toISOString());
    expect(despues.origen_proximo).toBe('codigo_personal');
    expect(despues.desde).toBeNull();
  });

  test('camiones sin lectura: con equipo y sin fuente de combustible detectada', async () => {
    const antes = (await leer())('camiones_sin_lectura');
    const empresa = await crearEmpresa();
    // Dejó de enviar combustible: espera desde esa fecha.
    const dejo = await crearCamion(empresa.id, { teltonikaImei: imei() });
    await guardarAnalisis(empresa.id, dejo.id, 'ninguna', MAS_ANTIGUA);
    // Con equipo y sin análisis todavía: espera desde que se asoció el equipo.
    const sinAnalisis = await crearCamion(empresa.id, { teltonikaImei: imei() });
    await handle.db.insert(schema.pendingDevices).values({
      imei: imei(),
      status: 'aprobado',
      assignedToVehicleId: sinAnalisis.id,
      assignedAt: ANTIGUA,
    });
    // No cuentan: envía combustible, no tiene equipo, o está retirado.
    const envia = await crearCamion(empresa.id, { teltonikaImei: imei() });
    await guardarAnalisis(empresa.id, envia.id, 'contador', null);
    await crearCamion(empresa.id);
    await crearCamion(empresa.id, { teltonikaImei: imei(), vehicleStatus: 'retirado' });

    const despues = (await leer())('camiones_sin_lectura');
    expect(despues.cantidad - antes.cantidad).toBe(2);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
  });

  test('equipos sin vehículo: conectados al gateway y sin asociar', async () => {
    const antes = (await leer())('equipos_sin_vehiculo');
    await handle.db.insert(schema.pendingDevices).values([
      { imei: imei(), firstConnectionAt: MAS_ANTIGUA },
      { imei: imei(), firstConnectionAt: ANTIGUA },
      { imei: imei(), firstConnectionAt: new Date('2000-01-01T00:00:00Z'), status: 'rechazado' },
    ]);
    const despues = (await leer())('equipos_sin_vehiculo');
    expect(despues.cantidad - antes.cantidad).toBe(2);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
  });

  test('solicitudes a Booster: las abiertas', async () => {
    const antes = (await leer())('solicitudes_booster');
    const empresa = await crearEmpresa();
    const a = await crearCamion(empresa.id);
    const b = await crearCamion(empresa.id);
    await handle.db.insert(schema.solicitudesBooster).values([
      {
        empresaId: empresa.id,
        vehiculoId: a.id,
        tipo: 'configurar_equipo_combustible',
        creadaEn: MAS_ANTIGUA,
      },
      {
        empresaId: empresa.id,
        vehiculoId: b.id,
        tipo: 'configurar_equipo_combustible',
        creadaEn: new Date('2000-01-01T00:00:00Z'),
        estado: 'resuelta',
        resueltaEn: ANTIGUA,
      },
    ]);
    const despues = (await leer())('solicitudes_booster');
    expect(despues.cantidad - antes.cantidad).toBe(1);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
  });

  test('desistimientos por resolver: con causa declarada y sin resolución de Booster', async () => {
    const antes = (await leer())('desistimientos_por_resolver');
    const empresa = await crearEmpresa();
    const dueno = await crearUsuario();
    const desistir = async (
      desistidoEn: Date,
      resolucion: 'pendiente' | 'acreditada' | null,
    ): Promise<void> => {
      const viaje = uno(
        await handle.db
          .insert(schema.trips)
          .values({
            trackingCode: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
            generadorCargaEmpresaId: empresa.id,
            createdByUserId: dueno.id,
            originAddressRaw: 'Av. Origen 100',
            originRegionCode: 'IV',
            destinationAddressRaw: 'Av. Destino 200',
            destinationRegionCode: 'V',
            cargoType: 'carga_seca',
            cargoWeightKg: 1000,
            pickupDateRaw: 'pendientes',
            proposedPriceClp: 100_000,
            status: 'esperando_match',
          })
          .returning({ id: schema.trips.id }),
      );
      const asignacion = uno(
        await handle.db
          .insert(schema.assignments)
          .values({
            tripId: viaje.id,
            empresaId: empresa.id,
            agreedPriceClp: 100_000,
            status: 'cancelado',
          })
          .returning({ id: schema.assignments.id }),
      );
      await handle.db.insert(schema.desistimientosTransportista).values({
        asignacionId: asignacion.id,
        tripId: viaje.id,
        empresaId: empresa.id,
        desistidoEn,
        tardio: true,
        causa: resolucion ? 'corte_de_ruta' : null,
        resolucion,
      });
    };
    await desistir(MAS_ANTIGUA, 'pendiente');
    await desistir(new Date('2000-01-01T00:00:00Z'), 'acreditada');
    await desistir(new Date('2000-01-02T00:00:00Z'), null);

    const despues = (await leer())('desistimientos_por_resolver');
    expect(despues.cantidad - antes.cantidad).toBe(1);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
  });

  test('desviaciones por revisar: guardadas, no descartadas y sin resolver', async () => {
    const antes = (await leer())('desviaciones_por_revisar');
    const empresa = await crearEmpresa();
    const camion = await crearCamion(empresa.id);
    const base = { vehiculoId: camion.id, empresaId: empresa.id, datos: {}, evidencia: {} };
    const fin = (inicio: Date) => new Date(inicio.getTime() + 3_600_000);
    const descartada = new Date('2000-01-01T00:00:00Z');
    const resuelta = new Date('2000-01-02T00:00:00Z');
    await handle.db.insert(schema.desviacionesCombustible).values([
      { ...base, inicio: MAS_ANTIGUA, fin: fin(MAS_ANTIGUA), estado: 'sin_confirmar' },
      { ...base, inicio: ANTIGUA, fin: fin(ANTIGUA), estado: 'confirmada' },
      { ...base, inicio: descartada, fin: fin(descartada), estado: 'descartada' },
      {
        ...base,
        inicio: resuelta,
        fin: fin(resuelta),
        estado: 'confirmada',
        resolucion: 'explicada',
        causa: 'Carga registrada tarde por el cliente.',
        resueltaEn: ANTIGUA,
      },
    ]);
    const despues = (await leer())('desviaciones_por_revisar');
    expect(despues.cantidad - antes.cantidad).toBe(2);
    expect(despues.desde).toBe(MAS_ANTIGUA.toISOString());
  });

  test('desviaciones por revisar: la retirada por el método no cuenta; la cerrada por antigüedad sí', async () => {
    const antes = (await leer())('desviaciones_por_revisar');
    const empresa = await crearEmpresa();
    const camion = await crearCamion(empresa.id);
    const marca = (tipo: string) => ({
      marca: { tipo, en: '2026-12-08T18:07:00.000Z', version_metodo: 10 },
    });
    const base = { vehiculoId: camion.id, empresaId: empresa.id, evidencia: {} };
    const fin = (inicio: Date) => new Date(inicio.getTime() + 3_600_000);
    const retirada = new Date('2000-02-01T00:00:00Z');
    const cerrada = new Date('2000-02-02T00:00:00Z');
    const confirmada = new Date('2000-02-03T00:00:00Z');
    await handle.db.insert(schema.desviacionesCombustible).values([
      {
        ...base,
        inicio: retirada,
        fin: fin(retirada),
        estado: 'sin_confirmar',
        datos: marca('retirada_por_metodo'),
      },
      {
        ...base,
        inicio: cerrada,
        fin: fin(cerrada),
        estado: 'sin_confirmar',
        datos: marca('cerrada_por_antiguedad'),
      },
      {
        ...base,
        inicio: confirmada,
        fin: fin(confirmada),
        estado: 'confirmada',
        datos: marca('confirmada_sin_deteccion'),
      },
    ]);
    const despues = (await leer())('desviaciones_por_revisar');
    expect(despues.cantidad - antes.cantidad).toBe(2);
    // La más antigua que cuenta es la cerrada, no la retirada.
    expect(despues.desde).toBe(cerrada.toISOString());
  });
});
