import analisisSoloNivel from '@booster-ai/fuel-report/fixture-analisis-solo-nivel';
import { VERSION_METODO_COMBUSTIBLE, analisisCombustibleSchema } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { analisisCombustible, telemetryPoints, vehicles } from '../../src/db/schema.js';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.SERVICE_NAME = 'booster-ai-api';
  process.env.SERVICE_VERSION = '0.0.0-test';
  process.env.LOG_LEVEL = 'error';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.REDIS_HOST = 'localhost';
  process.env.CORS_ALLOWED_ORIGINS = 'http://localhost:5173';
  process.env.FIREBASE_PROJECT_ID = 'test';
  process.env.API_AUDIENCE = 'https://api.boosterchile.com';
  process.env.ALLOWED_CALLER_SA = 'caller@booster-ai.iam.gserviceaccount.com';
});

type RoutesOpts = Parameters<
  typeof import('../../src/routes/vehiculos.js').createVehiculosRoutes
>[0];

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => noopLogger,
} as unknown as RoutesOpts['logger'];

const EMPRESA_ID = '11111111-1111-4111-8111-111111111111';
const VEHICLE_ID = '22222222-2222-4222-8222-222222222222';
const RUTA = `/vehiculos/${VEHICLE_ID}/informe-combustible`;

/**
 * Responde por tabla: el vehículo de la empresa y su análisis guardado.
 * Cualquier otra tabla (la telemetría entre ellas) hace fallar el test.
 */
function dbDe(opts: { vehiculo: boolean; resultado?: unknown }) {
  const tablas: unknown[] = [];
  const select = vi.fn(() => ({
    from: (tabla: unknown) => {
      tablas.push(tabla);
      let filas: unknown[];
      if (tabla === vehicles) {
        filas = opts.vehiculo ? [{ id: VEHICLE_ID, patente: 'ABCD12' }] : [];
      } else if (tabla === analisisCombustible) {
        filas = opts.resultado === undefined ? [] : [{ resultado: opts.resultado }];
      } else {
        throw new Error('El informe leyó una tabla que no debe leer.');
      }
      return { where: () => ({ limit: async () => filas }) };
    },
  }));
  return { db: { select } as unknown as RoutesOpts['db'], tablas };
}

async function buildApp(db: RoutesOpts['db'], conSesion = true) {
  const { createVehiculosRoutes } = await import('../../src/routes/vehiculos.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (conSesion) {
      c.set('userContext', {
        user: { id: 'u-1', firebaseUid: 'fb-1', email: 'test@x.com' },
        memberships: [],
        activeMembership: {
          membership: { id: 'm-1', role: 'visualizador' },
          empresa: {
            id: EMPRESA_ID,
            legalName: 'Transportes de Prueba SpA',
            isTransportista: true,
          },
        },
      } as never);
    }
    await next();
  });
  app.route('/vehiculos', createVehiculosRoutes({ db, logger: noopLogger }));
  return app;
}

describe('GET /vehiculos/:id/informe-combustible', () => {
  it('entrega el PDF del período desde el análisis guardado, sin leer la telemetría', async () => {
    const { db, tablas } = dbDe({ vehiculo: true, resultado: analisisSoloNivel });
    const res = await (await buildApp(db)).request(RUTA);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="informe-combustible-ABCD12-\d{4}-\d{2}-\d{2}\.pdf"/,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(10_000);
    expect(tablas).toEqual([vehicles, analisisCombustible]);
    expect(tablas).not.toContain(telemetryPoints);
  });

  it('el análisis de prueba es de la versión vigente', () => {
    expect(analisisCombustibleSchema.parse(analisisSoloNivel).version_metodo).toBe(
      VERSION_METODO_COMBUSTIBLE,
    );
  });

  it('un vehículo de otra empresa → 404, sin leer el análisis', async () => {
    const { db, tablas } = dbDe({ vehiculo: false, resultado: analisisSoloNivel });
    const res = await (await buildApp(db)).request(RUTA);
    expect(res.status).toBe(404);
    expect(tablas).toEqual([vehicles]);
  });

  it('un id que no es uuid → 404, sin consultar', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db)).request('/vehiculos/no-es-uuid/informe-combustible');
    expect(res.status).toBe(404);
    expect(tablas).toEqual([]);
  });

  it('sin análisis guardado de la versión vigente → 409 informe_no_disponible', async () => {
    const { db } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db)).request(RUTA);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'informe_no_disponible',
      code: 'informe_no_disponible',
    });
  });

  it('un análisis guardado con otra forma se trata como ausente → 409', async () => {
    const { db } = dbDe({ vehiculo: true, resultado: { version_metodo: 5 } });
    const res = await (await buildApp(db)).request(RUTA);
    expect(res.status).toBe(409);
  });

  it('sin sesión → 401', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db, false)).request(RUTA);
    expect(res.status).toBe(401);
    expect(tablas).toEqual([]);
  });
});
