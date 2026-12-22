import { randomUUID } from 'node:crypto';
import { MOTOR_VELOCIDAD_MOVIMIENTO_KMH, resolverEstadoMotor } from '@booster-ai/shared-schemas';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { leerActividadFlota } from '../../src/services/actividad-flota.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/** Actividad de la flota (`.specs/aprovechar-teltonika`), contra Postgres real. */
describe('integration: actividad de la flota', () => {
  let handle: TestDbHandle;
  let planId: string;
  const AHORA = new Date('2026-12-20T12:00:00.000Z');
  const T0 = Date.parse('2026-12-19T10:00:00.000Z');

  type Punto = { min: number; kmh?: number | null; io: Record<string, number> };
  const RALENTI = { '85': 700, '239': 1, '66': 28_000 };
  const APAGADO = { '85': 0, '239': 0, '66': 25_000 };

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function crearEmpresa(): Promise<string> {
    return uno(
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
  }

  async function crearCamion(
    empresaId: string,
    puntos: Punto[],
    extra: { teltonikaImei?: null; vehicleStatus?: 'retirado' } = {},
  ): Promise<string> {
    const imei = randomUUID().replace(/-/g, '').slice(0, 15);
    const id = uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          teltonikaImei: imei,
          unitType: 'camion_rigido',
          capacityKg: 10_000,
          ...extra,
        })
        .returning({ id: schema.vehicles.id }),
    ).id;
    if (puntos.length > 0) {
      await handle.db.insert(schema.telemetryPoints).values(
        puntos.map((p) => ({
          vehicleId: id,
          imei,
          timestampDevice: new Date(T0 + p.min * 60_000),
          priority: 0,
          latitude: '-33.45',
          longitude: '-70.6',
          speedKmh: p.kmh === undefined ? 0 : p.kmh,
          ioData: p.io,
        })),
      );
    }
    return id;
  }

  /** Un punto por minuto entre `desde` y `hasta`, ambos incluidos. */
  const tramo = (desde: number, hasta: number, io: Punto['io'], kmh?: number): Punto[] =>
    Array.from({ length: hasta - desde + 1 }, (_, i) => ({
      min: desde + i,
      io,
      ...(kmh === undefined ? {} : { kmh }),
    }));

  async function ralentiDe(puntos: Punto[]) {
    const empresaId = await crearEmpresa();
    await crearCamion(empresaId, puntos);
    const { vehiculos } = await leerActividadFlota({ db: handle.db, empresaId, ahora: AHORA });
    return uno(vehiculos).ralenti;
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

  test('suma las detenciones de 5 minutos o más y deja fuera las cortas', async () => {
    const r = await ralentiDe([
      ...tramo(0, 29, RALENTI),
      ...tramo(30, 59, RALENTI, 60),
      ...tramo(60, 63, RALENTI), // 4 minutos: un semáforo
      ...tramo(64, 89, RALENTI, 60),
      ...tramo(90, 101, RALENTI),
      ...tramo(102, 110, APAGADO),
    ]);
    // 30 + 12 minutos detenido; motor andando de 0 a 102.
    expect(r).toEqual({ horas: 0.7, detenciones: 2, mayor_minutos: 30, horas_motor: 1.7 });
  });

  test('5 minutos justos cuentan', async () => {
    const r = await ralentiDe([...tramo(0, 4, RALENTI), { min: 5, io: APAGADO }]);
    expect(r?.detenciones).toBe(1);
    expect(r?.mayor_minutos).toBe(5);
  });

  test('5 minutos justos cuentan también con puntos cada 20 segundos', async () => {
    const r = await ralentiDe([
      ...Array.from({ length: 15 }, (_, i) => ({ min: i / 3, io: RALENTI })),
      { min: 5, io: APAGADO },
    ]);
    expect(r?.detenciones).toBe(1);
  });

  test('un silencio de más de 5 minutos corta la detención y no suma', async () => {
    const r = await ralentiDe([
      ...tramo(0, 3, RALENTI),
      ...tramo(60, 63, RALENTI),
      { min: 64, io: APAGADO },
    ]);
    expect(r).toEqual({ horas: 0, detenciones: 0, mayor_minutos: 0, horas_motor: 0.1 });
  });

  test('sin puntos en la ventana es null; sin Teltonika o retirado no aparece', async () => {
    const empresaId = await crearEmpresa();
    const sinPuntos = await crearCamion(empresaId, []);
    const viejo = await crearCamion(empresaId, tramo(-60 * 24 * 8, -60 * 24 * 8 + 20, RALENTI));
    await crearCamion(empresaId, [], { teltonikaImei: null });
    await crearCamion(empresaId, tramo(0, 20, RALENTI), { vehicleStatus: 'retirado' });
    const { vehiculos } = await leerActividadFlota({ db: handle.db, empresaId, ahora: AHORA });
    expect(vehiculos.map((v) => v.vehiculo_id).sort()).toEqual([sinPuntos, viejo].sort());
    expect(vehiculos.every((v) => v.ralenti === null)).toBe(true);
  });

  test('una empresa no ve los camiones de otra', async () => {
    const [a, b] = [await crearEmpresa(), await crearEmpresa()];
    const propio = await crearCamion(a, tramo(0, 20, RALENTI));
    await crearCamion(b, tramo(0, 20, RALENTI));
    const { vehiculos } = await leerActividadFlota({ db: handle.db, empresaId: a, ahora: AHORA });
    expect(vehiculos.map((v) => v.vehiculo_id)).toEqual([propio]);
  });

  test('la regla SQL del motor da lo mismo que resolverEstadoMotor', async () => {
    const empresaId = await crearEmpresa();
    const casos: { id: string; kmh: number | null; io: Record<string, number> }[] = [];
    for (const rpm of [undefined, 0, 703]) {
      for (const llave of [undefined, 0, 1]) {
        for (const mv of [undefined, 0, 12_500, 13_500, 17_999, 18_000, 27_000, 32_000, 32_001]) {
          for (const kmh of [null, 0, 5, 6]) {
            const io: Record<string, number> = {};
            if (rpm !== undefined) {
              io['85'] = rpm;
            }
            if (llave !== undefined) {
              io['239'] = llave;
            }
            if (mv !== undefined) {
              io['66'] = mv;
            }
            const puntos = [0, 4, 8].map((min) => ({ min, kmh, io }));
            casos.push({ id: await crearCamion(empresaId, puntos), kmh, io });
          }
        }
      }
    }
    const { vehiculos } = await leerActividadFlota({ db: handle.db, empresaId, ahora: AHORA });
    const porId = new Map(vehiculos.map((v) => [v.vehiculo_id, v.ralenti]));
    const momento = new Date(T0);
    let andando = 0;
    for (const { id, kmh, io } of casos) {
      const { estado } = resolverEstadoMotor({
        io,
        velocidadKmh: kmh,
        timestampDevice: momento,
        ahora: momento,
      });
      const enMarcha = estado === 'en_marcha';
      andando += enMarcha ? 1 : 0;
      const quieto = kmh !== null && kmh <= MOTOR_VELOCIDAD_MOVIMIENTO_KMH;
      const caso = JSON.stringify({ kmh, io });
      expect((porId.get(id)?.horas_motor ?? 0) > 0, caso).toBe(enMarcha);
      if (estado === 'sin_dato') {
        expect(porId.get(id), caso).toBeNull();
      } else {
        expect(porId.get(id)?.detenciones, caso).toBe(enMarcha && quieto ? 1 : 0);
      }
    }
    expect(andando).toBeGreaterThan(50);
    expect(andando).toBeLessThan(casos.length);
  });
});
