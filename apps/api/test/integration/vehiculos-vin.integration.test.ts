import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createVehiculosRoutes } from '../../src/routes/vehiculos.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * VIN en la ficha del camión (`.specs/vin-ficha-camion/spec.md`, criterios 3
 * y 4). Contra Postgres real: el índice único parcial `uq_vehiculos_vin` y el
 * CHECK `chk_vehiculos_vin` viven en la base, y el `code` 23505 llega
 * envuelto por Drizzle.
 */
describe('integration: VIN del vehículo', () => {
  let handle: TestDbHandle;
  const noop = (): void => undefined;
  const logger = {
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    child: () => logger,
  } as never;

  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  async function fixture() {
    const { db } = handle;
    const suffix = randomUUID().slice(0, 8);
    const [plan] = await db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: `Plan vin ${suffix}`,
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
    const [empresa] = await db
      .insert(schema.empresas)
      .values({
        legalName: `Transportes VIN ${suffix}`,
        rut: rutAleatorio(),
        contactEmail: `vin-${suffix}@empresa.invalid`,
        contactPhone: '+56911111111',
        addressStreet: 'Calle Falsa 123',
        addressCity: 'Santiago',
        addressRegion: 'RM',
        isTransportista: true,
        planId,
      })
      .returning({ id: schema.empresas.id });
    if (!empresa) {
      throw new Error('fixture: empresa no creada');
    }
    return { empresaId: empresa.id };
  }

  function appPara(empresaId: string) {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('userContext', {
        user: { id: 'u-int', firebaseUid: 'fb-int', email: 'int@x.com' },
        memberships: [],
        activeMembership: {
          membership: { id: 'm-int', role: 'dueno' },
          empresa: {
            id: empresaId,
            legal_name: 'Transportes VIN',
            isTransportista: true,
            isGeneradorCarga: false,
          },
        },
      });
      await next();
    });
    app.route('/vehiculos', createVehiculosRoutes({ db: handle.db, logger }));
    return app;
  }

  const body = (plate: string, vin?: string | null) => ({
    plate,
    ...(vin === undefined ? {} : { vin }),
    vehicle_type: 'camion_pesado',
    body_type: 'furgon_cerrado',
    capacity_kg: 15000,
    year: 2018,
    brand: 'SCANIA',
    model: 'G440',
    fuel_type: 'diesel',
    curb_weight_kg: 10000,
  });
  const json = (payload: unknown, method: string) => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

  async function crear(app: Hono, plate: string, vin?: string | null): Promise<string> {
    const res = await app.request('/vehiculos', json(body(plate, vin), 'POST'));
    expect(res.status).toBe(201);
    return ((await res.json()) as { vehicle: { id: string } }).vehicle.id;
  }

  type Respuesta = { vehicle: { id: string; vin: string | null } };

  async function leerVin(app: Hono, id: string): Promise<string | null | undefined> {
    const res = await app.request(`/vehiculos/${id}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as Respuesta).vehicle.vin;
  }

  /** VIN de 17 caracteres válidos, distinto en cada llamada. */
  function vinAleatorio(): string {
    const alfabeto = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
    let vin = '';
    for (let i = 0; i < 17; i += 1) {
      vin += alfabeto.charAt(Math.floor(Math.random() * alfabeto.length));
    }
    return vin;
  }

  /** Patente con formato chileno, distinta en cada llamada. */
  function patenteAleatoria(): string {
    const letras = 'BCDFGHJKLPRSTVWXYZ';
    let patente = '';
    for (let i = 0; i < 4; i += 1) {
      patente += letras.charAt(Math.floor(Math.random() * letras.length));
    }
    return `${patente}${Math.floor(10 + Math.random() * 90)}`;
  }

  test('PATCH guarda el VIN normalizado y GET lo devuelve; null lo borra', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const id = await crear(app, patenteAleatoria());
    expect(await leerVin(app, id)).toBeNull();

    const vin = vinAleatorio();
    const escrito = `${vin.slice(0, 8).toLowerCase()} ${vin.slice(8)}`;
    const res = await app.request(`/vehiculos/${id}`, json({ vin: escrito }, 'PATCH'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Respuesta).vehicle.vin).toBe(vin);
    expect(await leerVin(app, id)).toBe(vin);

    const lista = await app.request('/vehiculos');
    const { vehicles } = (await lista.json()) as { vehicles: { id: string; vin: string | null }[] };
    expect(vehicles.find((v) => v.id === id)?.vin).toBe(vin);

    const borrado = await app.request(`/vehiculos/${id}`, json({ vin: null }, 'PATCH'));
    expect(borrado.status).toBe(200);
    expect(await leerVin(app, id)).toBeNull();
  });

  test('POST con VIN lo guarda', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const vin = vinAleatorio();
    const id = await crear(app, patenteAleatoria(), vin);
    expect(await leerVin(app, id)).toBe(vin);
  });

  test('VIN inválido → 400 y no se guarda', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const id = await crear(app, patenteAleatoria());
    const res = await app.request(`/vehiculos/${id}`, json({ vin: 'CORTO123' }, 'PATCH'));
    expect(res.status).toBe(400);
    expect(await leerVin(app, id)).toBeNull();
  });

  test('PATCH con el VIN de un vehículo de otra empresa → 409 vin_duplicado', async () => {
    const una = await fixture();
    const otra = await fixture();
    const vin = vinAleatorio();
    await crear(appPara(una.empresaId), patenteAleatoria(), vin);
    const appOtra = appPara(otra.empresaId);
    const id = await crear(appOtra, patenteAleatoria());
    const res = await appOtra.request(`/vehiculos/${id}`, json({ vin }, 'PATCH'));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'vin_duplicado' });
  });

  test('POST con un VIN ya usado en la misma empresa → 409 vin_duplicado', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const vin = vinAleatorio();
    await crear(app, patenteAleatoria(), vin);
    const res = await app.request('/vehiculos', json(body(patenteAleatoria(), vin), 'POST'));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'vin_duplicado' });
  });

  test('patente repetida sigue respondiendo plate_duplicate', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const patente = patenteAleatoria();
    await crear(app, patente, vinAleatorio());
    const res = await app.request('/vehiculos', json(body(patente, vinAleatorio()), 'POST'));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'plate_duplicate' });
  });

  test('dos vehículos sin VIN se guardan', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const uno = await crear(app, patenteAleatoria());
    const dos = await crear(app, patenteAleatoria(), null);
    expect(await leerVin(app, uno)).toBeNull();
    expect(await leerVin(app, dos)).toBeNull();
  });

  test('PATCH con el mismo VIN del propio vehículo → 200', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const vin = vinAleatorio();
    const id = await crear(app, patenteAleatoria(), vin);
    const res = await app.request(`/vehiculos/${id}`, json({ vin, brand: 'VOLVO' }, 'PATCH'));
    expect(res.status).toBe(200);
  });

  test('la base rechaza un VIN en minúsculas aunque no pase por la ruta', async () => {
    const f = await fixture();
    const app = appPara(f.empresaId);
    const id = await crear(app, patenteAleatoria());
    await expect(
      handle.pool.query('UPDATE vehiculos SET vin = $1 WHERE id = $2', ['ys2r4x20005399401', id]),
    ).rejects.toMatchObject({ constraint: 'chk_vehiculos_vin' });
  });
});
