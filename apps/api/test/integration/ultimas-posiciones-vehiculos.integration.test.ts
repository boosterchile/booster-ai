import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { ultimasPosicionesDeVehiculos } from '../../src/services/ultimas-posiciones-vehiculos.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/flota-ultimas-posiciones-rapidas` contra Postgres real: las tres
 * búsquedas (equipo propio, espejo y teléfono) devuelven la última posición
 * de cada vehículo desde la fuente que le corresponde.
 */
describe('integration: última posición por vehículo', () => {
  let handle: TestDbHandle;
  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  function uno<T>(rows: T[], que: string): T {
    const row = rows[0];
    if (!row) {
      throw new Error(`fixture: ${que} no creado`);
    }
    return row;
  }

  async function empresa() {
    const { db } = handle;
    const [plan] = await db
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
    const planId =
      plan?.id ?? (await db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).at(0)?.id;
    if (!planId) {
      throw new Error('fixture: plan no disponible');
    }
    const s = randomUUID().slice(0, 8);
    return uno(
      await db
        .insert(schema.empresas)
        .values({
          legalName: `Posiciones ${s}`,
          rut: rutAleatorio(),
          contactEmail: `p-${s}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: true,
          isGeneradorCarga: false,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id }),
      'empresa',
    );
  }

  async function vehiculo(
    empresaId: string,
    extra: Partial<typeof schema.vehicles.$inferInsert> = {},
  ) {
    const fila = uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId,
          plate: `UP${randomUUID().slice(0, 8).toUpperCase()}`,
          vehicleType: 'camion_mediano',
          capacityKg: 5000,
          ...extra,
        })
        .returning({
          id: schema.vehicles.id,
          teltonika_imei: schema.vehicles.teltonikaImei,
          teltonika_imei_espejo: schema.vehicles.teltonikaImeiEspejo,
        }),
      'vehículo',
    );
    return fila;
  }

  const imei = () => `86${String(Math.floor(Math.random() * 1e13)).padStart(13, '0')}`;
  const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);

  function telemetria(
    vehicleId: string,
    elImei: string,
    puntos: { hace: number; lat: string | null; lng?: string | null }[],
  ) {
    return handle.db.insert(schema.telemetryPoints).values(
      puntos.map((p) => ({
        vehicleId,
        imei: elImei,
        timestampDevice: hace(p.hace),
        priority: 0,
        latitude: p.lat,
        longitude: p.lng === undefined ? '-70.6000000' : p.lng,
        speedKmh: 40,
        angleDeg: 90,
        ioData: {},
      })),
    );
  }

  test('cada vehículo sale con su última posición válida, desde su fuente', async () => {
    const { db } = handle;
    const e = await empresa();
    const imeiPropio = imei();
    const imeiOrigen = imei();

    const propio = await vehiculo(e.id, { teltonikaImei: imeiPropio });
    const propioSinPuntos = await vehiculo(e.id, { teltonikaImei: imei() });
    const origenDelEspejo = await vehiculo(e.id, { teltonikaImei: imeiOrigen });
    const espejo = await vehiculo(e.id, { teltonikaImeiEspejo: imeiOrigen });
    const conTelefono = await vehiculo(e.id);
    const sinNada = await vehiculo(e.id);

    await telemetria(propio.id, imeiPropio, [
      { hace: 60, lat: '-33.1000000' },
      { hace: 10, lat: '-33.2000000' },
      // Los más recientes no sirven: sin fix (0,0) y sin coordenada.
      { hace: 5, lat: '0', lng: '0' },
      { hace: 2, lat: null, lng: null },
    ]);
    await telemetria(origenDelEspejo.id, imeiOrigen, [
      { hace: 40, lat: '-36.1000000' },
      { hace: 20, lat: '-36.2000000' },
    ]);

    const s = randomUUID().slice(0, 8);
    const usuario = uno(
      await db
        .insert(schema.users)
        .values({
          firebaseUid: `fb-${s}`,
          email: `u-${s}@test.invalid`,
          fullName: 'Conductor',
          rut: rutAleatorio(),
        })
        .returning({ id: schema.users.id }),
      'usuario',
    );
    await db.insert(schema.posicionesMovilConductor).values([
      {
        vehicleId: conTelefono.id,
        userId: usuario.id,
        timestampDevice: hace(30),
        latitude: '-34.1000000',
        longitude: '-70.7000000',
        speedKmh: '10.00',
        headingDeg: 45,
      },
      {
        vehicleId: conTelefono.id,
        userId: usuario.id,
        timestampDevice: hace(3),
        latitude: '-34.2000000',
        longitude: '-70.7000000',
        speedKmh: '41.50',
        headingDeg: 180,
      },
    ]);

    const posiciones = await ultimasPosicionesDeVehiculos(db, [
      propio,
      propioSinPuntos,
      origenDelEspejo,
      espejo,
      conTelefono,
      sinNada,
    ]);

    expect(posiciones.get(propio.id)).toMatchObject({
      latitude: '-33.2000000',
      longitude: '-70.6000000',
      speed_kmh: 40,
      angle_deg: 90,
    });
    expect(posiciones.get(propio.id)?.timestamp_device).toBeInstanceOf(Date);
    expect(posiciones.has(propioSinPuntos.id)).toBe(false);
    expect(posiciones.get(origenDelEspejo.id)).toMatchObject({ latitude: '-36.2000000' });
    // El espejo lee el stream del otro vehículo, por IMEI.
    expect(posiciones.get(espejo.id)).toMatchObject({ latitude: '-36.2000000' });
    expect(posiciones.get(conTelefono.id)).toMatchObject({
      latitude: '-34.2000000',
      longitude: '-70.7000000',
      speed_kmh: 41.5,
      angle_deg: 180,
    });
    expect(posiciones.has(sinNada.id)).toBe(false);
  });
});
