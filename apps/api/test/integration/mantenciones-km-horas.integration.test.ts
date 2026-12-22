import { randomUUID } from 'node:crypto';
import type { Logger } from '@booster-ai/logger';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { programarMantencion } from '../../src/services/booster-fleet.js';
import {
  acumularHorasMotor,
  leerLecturasMantencion,
} from '../../src/services/lecturas-mantencion.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/** Mantenciones por km y horas (`.specs/aprovechar-teltonika`, entrega 4), contra Postgres real. */
describe('integration: mantenciones por kilómetros y horas de motor', () => {
  let handle: TestDbHandle;
  let empresaId: string;
  const MIN = 60_000;
  const HORA = 60 * MIN;
  const T0 = Date.parse('2026-12-10T00:00:00.000Z');
  const en = (horas: number) => new Date(T0 + horas * HORA);
  const ANDANDO = { '85': 900, '239': 1 };
  const APAGADO = { '85': 0, '239': 0 };
  const noop = () => undefined;
  const logger = { info: noop, warn: noop, error: noop } as never as Logger;

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  const crearCamion = async (teltonikaImei: string | null = randomUUID().slice(0, 15)) =>
    uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          unitType: 'camion_rigido',
          capacityKg: 10_000,
          teltonikaImei,
        })
        .returning({ id: schema.vehicles.id }),
    ).id;

  const punto = (vehicleId: string, instante: Date, ioData: Record<string, number>) =>
    handle.db.insert(schema.telemetryPoints).values({
      vehicleId,
      imei: vehicleId.slice(0, 15),
      timestampDevice: instante,
      priority: 0,
      latitude: '-33.45',
      longitude: '-70.6',
      speedKmh: 0,
      ioData,
    });

  /** Un punto por minuto en `[desde, hasta)`, en horas desde T0. */
  const motor = async (vehicleId: string, desde: number, hasta: number, ioData = ANDANDO) => {
    await handle.db.insert(schema.telemetryPoints).values(
      Array.from({ length: Math.round((hasta - desde) * 60) }, (_, i) => ({
        vehicleId,
        imei: vehicleId.slice(0, 15),
        timestampDevice: new Date(T0 + desde * HORA + i * MIN),
        priority: 0,
        latitude: '-33.45',
        longitude: '-70.6',
        speedKmh: 0,
        ioData,
      })),
    );
    await punto(vehicleId, en(hasta), APAGADO);
  };

  const crearMantencion = async (
    vehiculoId: string,
    extra: Partial<typeof schema.mantencionesVehiculo.$inferInsert>,
  ) =>
    uno(
      await handle.db
        .insert(schema.mantencionesVehiculo)
        .values({
          empresaId,
          vehiculoId,
          tipo: 'preventiva',
          titulo: 'Aceite',
          programadaPara: '2027-06-01',
          createdAt: en(0),
          ...extra,
        })
        .returning(),
    );

  const releer = async (id: string) =>
    uno(
      await handle.db
        .select()
        .from(schema.mantencionesVehiculo)
        .where(eq(schema.mantencionesVehiculo.id, id)),
    );

  const lectura = async (id: string, ahora: Date) =>
    (await leerLecturasMantencion({ db: handle.db, mantenciones: [await releer(id)], ahora })).get(
      id,
    );

  beforeAll(async () => {
    handle = createTestDb();
    await handle.db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: 'Plan',
        description: 'fixture',
        monthlyPriceClp: 0,
        features: {},
      })
      .onConflictDoNothing({ target: schema.plans.slug });
  });
  beforeEach(async () => {
    const planId = uno(
      await handle.db.select({ id: schema.plans.id }).from(schema.plans).limit(1),
    ).id;
    empresaId = uno(
      await handle.db
        .insert(schema.empresas)
        .values({
          legalName: `Transportes ${randomUUID().slice(0, 8)}`,
          rut: rutAleatorio(),
          contactEmail: `${randomUUID().slice(0, 8)}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Coquimbo',
          addressRegion: 'IV',
          isTransportista: true,
          isGeneradorCarga: false,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id }),
    ).id;
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('cuenta las horas de motor desde que se programa, no las de antes', async () => {
    const camion = await crearCamion();
    await motor(camion, -3, -1);
    await motor(camion, 1, 4);
    const m = await crearMantencion(camion, { horasMotorObjetivo: 250 });
    expect((await lectura(m.id, en(10)))?.horasMotor).toBeCloseTo(3, 5);
  });

  test('acumulado por partes más lo de hoy es igual a contarlo de una vez', async () => {
    const camion = await crearCamion();
    await motor(camion, 1, 4);
    await motor(camion, 25.5, 28);
    await motor(camion, 60, 61);
    const m = await crearMantencion(camion, { horasMotorObjetivo: 250 });
    // El corte de las 26 h cae a mitad de un tramo con el motor andando.
    await acumularHorasMotor({ db: handle.db, ahora: en(50) });
    const primera = await releer(m.id);
    expect(primera.motorContadoHasta).toEqual(en(26));
    expect(primera.segundosMotor).toBe(3.5 * 3600);
    await acumularHorasMotor({ db: handle.db, ahora: en(50) });
    expect((await releer(m.id)).segundosMotor).toBe(3.5 * 3600);
    await acumularHorasMotor({ db: handle.db, ahora: en(60) });
    expect((await releer(m.id)).segundosMotor).toBe(5.5 * 3600);
    expect((await lectura(m.id, en(62)))?.horasMotor).toBeCloseTo(6.5, 5);
  });

  test('un punto que llega tarde dentro de las 24 h todavía cuenta', async () => {
    const camion = await crearCamion();
    const m = await crearMantencion(camion, { horasMotorObjetivo: 250 });
    await acumularHorasMotor({ db: handle.db, ahora: en(40) });
    await motor(camion, 20, 22); // el equipo sube a la hora 40 lo que guardó sin señal
    expect((await lectura(m.id, en(41)))?.horasMotor).toBeCloseTo(2, 5);
  });

  test('no acumula en mantenciones cerradas, sin horas ni recién creadas', async () => {
    const camion = await crearCamion();
    await motor(camion, 1, 4);
    const cerradas = [
      await crearMantencion(camion, { horasMotorObjetivo: 250, realizadaEn: en(5) }),
      await crearMantencion(camion, { horasMotorObjetivo: 250, canceladaEn: en(5) }),
      await crearMantencion(camion, { kilometrajeObjetivo: 1000 }),
      await crearMantencion(camion, { horasMotorObjetivo: 250, createdAt: en(39) }),
    ];
    await acumularHorasMotor({ db: handle.db, ahora: en(40) });
    for (const { id } of cerradas) {
      expect(await releer(id)).toMatchObject({ segundosMotor: 0, motorContadoHasta: null });
    }
  });

  test('toma el último odómetro CAN y descarta el que salta entre valores', async () => {
    const [estable, salta, sinCan, viejo] = [
      await crearCamion(),
      await crearCamion(),
      await crearCamion(),
      await crearCamion(),
    ];
    await punto(estable, en(1), { '87': 98_000_000 });
    await punto(estable, en(3), { '87': 99_500_900 });
    await punto(estable, en(4), { '87': 0 });
    await punto(salta, en(1), { '87': 447_773_000 });
    await punto(salta, en(3), { '87': 48_190_000 });
    await punto(sinCan, en(1), { '16': 5_000_000 });
    // En taller hace 8 días: vale su última lectura, no una ventana vacía.
    await punto(viejo, en(-24 * 8), { '87': 98_000_000 });
    const km = async (vehiculoId: string) =>
      (
        await lectura(
          (
            await crearMantencion(vehiculoId, { kilometrajeObjetivo: 100_000 })
          ).id,
          en(5),
        )
      )?.odometroKm;
    expect(await km(estable)).toBe(99_500);
    expect(await km(salta)).toBeNull();
    expect(await km(sinCan)).toBeNull();
    expect(await km(viejo)).toBe(98_000);
  });

  test('dos corridas a la vez no suman dos veces', async () => {
    const camion = await crearCamion();
    await motor(camion, 1, 4);
    const m = await crearMantencion(camion, { horasMotorObjetivo: 250 });
    await Promise.all([
      acumularHorasMotor({ db: handle.db, ahora: en(50) }),
      acumularHorasMotor({ db: handle.db, ahora: en(51) }),
    ]);
    const contada = await releer(m.id);
    expect(contada.segundosMotor).toBe(3 * 3600);
  });

  test('al quitar el equipo se conservan las horas ya contadas', async () => {
    const camion = await crearCamion();
    await motor(camion, 1, 4);
    const m = await crearMantencion(camion, { horasMotorObjetivo: 3 });
    await acumularHorasMotor({ db: handle.db, ahora: en(50) });
    await handle.db
      .update(schema.vehicles)
      .set({ teltonikaImei: null })
      .where(eq(schema.vehicles.id, camion));
    expect((await lectura(m.id, en(51)))?.horasMotor).toBe(3);
  });

  test('sin equipo Teltonika no hay horas de motor', async () => {
    const m = await crearMantencion(await crearCamion(null), { horasMotorObjetivo: 250 });
    expect((await lectura(m.id, en(5)))?.horasMotor).toBeNull();
  });

  test('programar guarda las horas y responde el estado según el kilometraje', async () => {
    const camion = await crearCamion();
    const ahora = new Date();
    await punto(camion, new Date(ahora.getTime() - HORA), { '87': 99_500_000 });
    const r = await programarMantencion({
      db: handle.db,
      logger,
      empresaId,
      ahora,
      input: {
        vehiculo_id: camion,
        tipo: 'preventiva',
        titulo: 'Aceite',
        programada_para: '2099-06-01',
        kilometraje_objetivo: 100_000,
        horas_motor_objetivo: 250,
        notas: undefined,
      },
    });
    expect(r).toMatchObject({
      ok: true,
      mantencion: {
        estado: 'proxima',
        faltan_km: 500,
        horas_motor_objetivo: 250,
        faltan_horas_motor: 250,
      },
    });
  });
});
