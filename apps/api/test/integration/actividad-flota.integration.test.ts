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

  describe('alertas de temperatura y AdBlue', () => {
    const TEMP = (c: number) => ({ '115': Math.round(c * 10) });
    const ADBLUE = (pct: number) => ({ '111': pct });
    const de = async (puntos: Punto[]) => {
      const empresaId = await crearEmpresa();
      await crearCamion(empresaId, puntos);
      return uno((await leerActividadFlota({ db: handle.db, empresaId, ahora: AHORA })).vehiculos);
    };

    test('cuenta los tramos sobre 105 °C de 5 minutos o más, con su máxima y su término', async () => {
      const { temperatura_motor } = await de([
        ...tramo(0, 9, TEMP(90)),
        ...tramo(10, 15, TEMP(106)), // 5 minutos justos
        ...tramo(16, 30, TEMP(95)),
        ...tramo(31, 34, TEMP(112)), // 3 minutos
        ...tramo(35, 40, TEMP(105)), // en el límite, no sobre él
        ...tramo(41, 49, TEMP(107)),
        { min: 50, io: TEMP(109.5) },
        ...tramo(51, 60, TEMP(90)),
      ]);
      expect(temperatura_motor).toEqual({
        episodios: 2,
        maxima_c: 109.5,
        ultimo_en: new Date(T0 + 50 * 60_000).toISOString(),
        actual_c: 90,
        leido_en: new Date(T0 + 60 * 60_000).toISOString(),
      });
    });

    test('un silencio de más de 5 minutos no une dos lecturas altas', async () => {
      const { temperatura_motor } = await de([
        { min: 0, io: TEMP(108) },
        { min: 6, io: TEMP(108) },
        { min: 10, io: TEMP(108) },
      ]);
      expect(temperatura_motor).toMatchObject({ episodios: 0, maxima_c: null, ultimo_en: null });
    });

    test('un silencio de 5 minutos justos no corta', async () => {
      const { temperatura_motor } = await de([
        { min: 0, io: TEMP(108) },
        { min: 5, io: TEMP(108) },
      ]);
      expect(temperatura_motor).toMatchObject({ episodios: 1, maxima_c: 108 });
    });

    test('los puntos sin temperatura no cortan el tramo, y una lectura imposible no cuenta', async () => {
      const { temperatura_motor } = await de(
        tramo(0, 8, TEMP(107)).map((p, i) =>
          i === 3 ? { ...p, io: { '239': 1 } } : i === 5 ? { ...p, io: { '115': 65_535 } } : p,
        ),
      );
      expect(temperatura_motor).toMatchObject({ episodios: 1, maxima_c: 107 });
    });

    test('un valor suelto errado de AdBlue no avisa; uno sostenido, sí', async () => {
      const suelto = await de([...tramo(0, 20, ADBLUE(51)), { min: 21, io: ADBLUE(10) }]);
      expect(suelto.adblue).toEqual({
        pct: 51,
        leido_en: new Date(T0 + 21 * 60_000).toISOString(),
        bajo: false,
      });
      const sostenido = await de([...tramo(0, 20, ADBLUE(51)), ...tramo(21, 30, ADBLUE(14))]);
      expect(sostenido.adblue).toMatchObject({ pct: 14, bajo: true });
      expect((await de(tramo(0, 9, ADBLUE(15)))).adblue).toMatchObject({ pct: 15, bajo: false });
    });

    test('sin esas lecturas, o fuera de la ventana, es null', async () => {
      const sinCan = await de(tramo(0, 5, RALENTI));
      expect(sinCan).toMatchObject({ temperatura_motor: null, adblue: null });
      const viejo = -60 * 24 * 8;
      expect(await de(tramo(viejo, viejo + 9, { ...TEMP(110), ...ADBLUE(5) }))).toMatchObject({
        temperatura_motor: null,
        adblue: null,
      });
    });
  });

  describe('manejo', () => {
    type Tipo = (typeof schema.greenDrivingEvents.$inferInsert)['type'];
    const evento = async (vehicleId: string, min: number, type: Tipo, severity: number) => {
      await handle.db.insert(schema.greenDrivingEvents).values({
        vehicleId,
        imei: 'x',
        timestampDevice: new Date(T0 + min * 60_000),
        type,
        severity: String(severity),
        unit: type === 'exceso_velocidad' ? 'km/h' : 'mG',
      });
    };
    const conductor = async (fullName: string) =>
      uno(
        await handle.db
          .insert(schema.users)
          .values({
            firebaseUid: randomUUID(),
            email: `${randomUUID()}@conductor.invalid`,
            fullName,
          })
          .returning({ id: schema.users.id }),
      ).id;
    const viaje = async (
      empresaId: string,
      vehicleId: string,
      driverUserId: string,
      desdeMin: number | null,
      hastaMin: number | null,
      status: 'recogido' | 'entregado' | 'cancelado' = 'entregado',
      rutaId: string | null = null,
    ) => {
      const trip = uno(
        await handle.db
          .insert(schema.trips)
          .values({
            trackingCode: `T-${randomUUID().slice(0, 8)}`,
            originAddressRaw: 'A',
            destinationAddressRaw: 'B',
            cargoType: 'carga_seca',
            pickupDateRaw: 'hoy',
          })
          .returning({ id: schema.trips.id }),
      );
      await handle.db.insert(schema.assignments).values({
        tripId: trip.id,
        empresaId,
        vehicleId,
        driverUserId,
        rutaId,
        status,
        agreedPriceClp: 1,
        pickedUpAt: desdeMin === null ? null : new Date(T0 + desdeMin * 60_000),
        deliveredAt: hastaMin === null ? null : new Date(T0 + hastaMin * 60_000),
      });
      return trip.id;
    };
    const leer = async (empresaId: string) =>
      uno((await leerActividadFlota({ db: handle.db, empresaId, ahora: AHORA })).vehiculos);

    test('cuenta los eventos por cada 100 km y cada exceso una vez', async () => {
      const empresaId = await crearEmpresa();
      // 120 minutos a 60 km/h: 120 km.
      const id = await crearCamion(empresaId, tramo(0, 120, RALENTI, 60));
      await evento(id, 10, 'exceso_velocidad', 93);
      await evento(id, 12, 'exceso_velocidad', 87); // aviso de término
      await evento(id, 20, 'frenado_brusco', 33);
      await evento(id, 21, 'aceleracion_brusca', 40);
      await evento(id, 22, 'curva_brusca', 40);
      await evento(id, 23, 'curva_brusca', 40);
      await evento(id, 24, 'curva_brusca', 40);
      await evento(id, -8 * 24 * 60, 'curva_brusca', 40); // fuera de la ventana
      expect((await leer(empresaId)).manejo).toEqual({
        km: 120,
        aceleraciones_bruscas: 1,
        frenados_bruscos: 1,
        curvas_bruscas: 3,
        excesos_velocidad: 1,
        eventos_100_km: 5,
      });
    });

    test('un silencio largo no suma kilómetros, y bajo 50 km no hay tasa', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, [
        ...tramo(0, 20, RALENTI, 60),
        ...tramo(120, 130, RALENTI, 60),
      ]);
      await evento(id, 5, 'frenado_brusco', 33);
      const { manejo } = await leer(empresaId);
      expect(manejo).toMatchObject({ km: 30, frenados_bruscos: 1, eventos_100_km: null });
    });

    test('un camión que no se movió no tiene manejo', async () => {
      const empresaId = await crearEmpresa();
      await crearCamion(empresaId, tramo(0, 30, RALENTI));
      const camion = await leer(empresaId);
      expect(camion.manejo).toBeNull();
      expect(camion.manejo_por_conductor).toEqual([]);
    });

    test('la deriva del GPS de un camión detenido no es manejo', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 120, RALENTI, 2));
      await evento(id, 5, 'curva_brusca', 40);
      expect((await leer(empresaId)).manejo).toBeNull();
    });

    test('un viaje abierto hace más de 30 días no le suma a su conductor', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 100, RALENTI, 60));
      await viaje(empresaId, id, await conductor('Ana'), -31 * 24 * 60, null, 'recogido');
      const camion = await leer(empresaId);
      expect(camion.manejo?.km).toBe(100);
      expect(camion.manejo_por_conductor).toEqual([]);
    });

    test('si cambia el conductor en ruta, al nuevo le cuenta desde el cambio', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 200, RALENTI, 60));
      const tripId = await viaje(empresaId, id, await conductor('Beto'), 0, 200);
      await handle.db.insert(schema.tripEvents).values({
        tripId,
        eventType: 'conductor_asignado',
        source: 'web',
        recordedAt: new Date(T0 + 140 * 60_000),
      });
      expect((await leer(empresaId)).manejo_por_conductor).toMatchObject([
        { nombre: 'Beto', km: 60 },
      ]);
    });

    test('con dos conductores a la vez en el camión, no le cuenta a ninguno', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 200, RALENTI, 60));
      await viaje(empresaId, id, await conductor('Ana'), 0, 120);
      await viaje(empresaId, id, await conductor('Beto'), 60, 200);
      expect((await leer(empresaId)).manejo_por_conductor).toMatchObject([
        { nombre: 'Ana', km: 60 },
        { nombre: 'Beto', km: 80 },
      ]);
    });

    test('vehículo y conductor salen de la ruta de la asignación', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 100, RALENTI, 60));
      const ruta = uno(
        await handle.db
          .insert(schema.rutas)
          .values({ empresaId, vehicleId: id, driverUserId: await conductor('Carla') })
          .returning({ id: schema.rutas.id }),
      );
      await viaje(empresaId, id, await conductor('Ana'), 0, 100, 'entregado', ruta.id);
      expect((await leer(empresaId)).manejo_por_conductor).toMatchObject([{ nombre: 'Carla' }]);
    });

    test('al conductor le cuenta solo su viaje, y una vez con dos cargas en la ruta', async () => {
      const empresaId = await crearEmpresa();
      const id = await crearCamion(empresaId, tramo(0, 300, RALENTI, 60));
      const ana = await conductor('Ana');
      const beto = await conductor('Beto');
      await viaje(empresaId, id, ana, 0, 100);
      await viaje(empresaId, id, ana, 40, 100);
      await viaje(empresaId, id, beto, 200, null, 'recogido');
      await viaje(empresaId, id, beto, 100, 200, 'cancelado');
      await viaje(empresaId, id, beto, null, null);
      await evento(id, 50, 'frenado_brusco', 33); // Ana
      await evento(id, 150, 'frenado_brusco', 33); // sin viaje
      await evento(id, 250, 'exceso_velocidad', 93); // Beto
      const camion = await leer(empresaId);
      expect(camion.manejo).toMatchObject({ km: 300, frenados_bruscos: 2, eventos_100_km: 1 });
      expect(camion.manejo_por_conductor).toEqual([
        expect.objectContaining({
          conductor_id: ana,
          nombre: 'Ana',
          km: 100,
          frenados_bruscos: 1,
          excesos_velocidad: 0,
          eventos_100_km: 1,
        }),
        expect.objectContaining({
          conductor_id: beto,
          nombre: 'Beto',
          km: 100,
          frenados_bruscos: 0,
          excesos_velocidad: 1,
          eventos_100_km: 1,
        }),
      ]);
    });
  });
});
