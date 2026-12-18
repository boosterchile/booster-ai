import recorridoUnDia from '@booster-ai/fuel-report/fixture-recorrido-un-dia';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { telemetryPoints, users, vehicles } from '../../src/db/schema.js';

type FuelReport = typeof import('@booster-ai/fuel-report');

/** El informe real, con un espía para ver lo que la ruta le entrega. */
const entradas = vi.hoisted(() => ({ vistas: [] as unknown[] }));
vi.mock('@booster-ai/fuel-report', async (original) => {
  const real = await original<FuelReport>();
  return {
    ...real,
    informeRecorridoPdf: (entrada: Parameters<FuelReport['informeRecorridoPdf']>[0]) => {
      entradas.vistas.push(entrada);
      return real.informeRecorridoPdf(entrada);
    },
  };
});

/** El contador de descargas, para ver con qué etiquetas se cuenta cada resultado. */
const contador = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('../../src/observability/business-metrics.js', async (original) => ({
  ...(await original<typeof import('../../src/observability/business-metrics.js')>()),
  getBusinessCounter: () => contador,
}));

type Entrada = Parameters<FuelReport['informeRecorridoPdf']>[0];
function ultimaEntrada(): Entrada {
  return entradas.vistas[entradas.vistas.length - 1] as Entrada;
}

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
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const BASE = `/vehiculos/${VEHICLE_ID}`;
/** El día del fixture, de medianoche a medianoche en Chile. */
const DIA = 'desde=2026-09-09T03:00:00.000Z&hasta=2026-09-10T03:00:00.000Z';

/** Las filas de telemetría como las entrega Postgres: coordenadas `numeric` en texto. */
function filasDelDia() {
  return (recorridoUnDia as [number, number, number, number][]).map(([tMs, lat, lng, speed]) => ({
    ts: new Date(tMs),
    lat: String(lat),
    lng: String(lng),
    speed,
    io: null,
  }));
}

/** Responde por tabla: el vehículo de la empresa y sus puntos. Otra tabla hace fallar el test. */
function dbDe(opts: { vehiculo: boolean; puntos?: unknown[]; impersonador?: unknown }) {
  const tablas: unknown[] = [];
  /** Los valores con que se filtró cada consulta, en orden. */
  const filtros: unknown[][] = [];
  const anotar = (condicion: unknown) => {
    filtros.push(new PgDialect().sqlToQuery(condicion as never).params);
  };
  const select = vi.fn(() => ({
    from: (tabla: unknown) => {
      tablas.push(tabla);
      if (tabla === vehicles) {
        const filas = opts.vehiculo ? [{ id: VEHICLE_ID, patente: 'ABCD12', plate: 'ABCD12' }] : [];
        return {
          where: (condicion: unknown) => {
            anotar(condicion);
            return { limit: async () => filas };
          },
        };
      }
      if (tabla === telemetryPoints) {
        return {
          where: (condicion: unknown) => {
            anotar(condicion);
            return { orderBy: async () => opts.puntos ?? [] };
          },
        };
      }
      if (tabla === users) {
        return {
          where: (condicion: unknown) => {
            anotar(condicion);
            return { limit: async () => (opts.impersonador ? [opts.impersonador] : []) };
          },
        };
      }
      throw new Error('El informe leyó una tabla que no debe leer.');
    },
  }));
  return { db: { select } as unknown as RoutesOpts['db'], tablas, filtros };
}

async function buildApp(
  db: RoutesOpts['db'],
  conSesion = true,
  impersonatedBy: string | null = null,
) {
  const { createVehiculosRoutes } = await import('../../src/routes/vehiculos.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (conSesion) {
      c.set('userContext', {
        user: { id: 'u-1', firebaseUid: 'fb-1', email: 'test@x.com' },
        memberships: [],
        impersonatedBy,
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

describe('GET /vehiculos/:id/informe-recorrido', () => {
  it('entrega el PDF del rango, con la distancia de la pantalla «Recorrido»', async () => {
    const { db, tablas, filtros } = dbDe({ vehiculo: true, puntos: filasDelDia() });
    const app = await buildApp(db);
    const res = await app.request(`${BASE}/informe-recorrido?${DIA}`);
    expect(res.status).toBe(200);
    // El vehículo se busca por su id y por la empresa de la sesión; los puntos, por el rango.
    expect(filtros[0]).toEqual([VEHICLE_ID, EMPRESA_ID]);
    expect(filtros[1]).toEqual([
      VEHICLE_ID,
      '2026-09-09T03:00:00.000Z',
      '2026-09-10T03:00:00.000Z',
    ]);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="informe-recorrido-ABCD12-2026-09-09\.pdf"/,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(tablas).toEqual([vehicles, telemetryPoints]);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');

    const traza = await app.request(`${BASE}/traza?${DIA}`);
    const { resumen } = (await traza.json()) as {
      resumen: { distancia_km: number; duracion_min: number };
    };
    // Referencia independiente: 218,447 km, la suma haversine calculada fuera del repo.
    expect(resumen.distancia_km).toBeCloseTo(218.447, 1);
    const entrada = ultimaEntrada();
    expect(entrada.distanciaKm).toBe(resumen.distancia_km);
    expect(entrada.movimientoMin).toBe(resumen.duracion_min);
    expect(entrada.puntos).toHaveLength(2819);
    expect(entrada.patente).toBe('ABCD12');
    expect(entrada.empresa).toBe('Transportes de Prueba SpA');
    expect(entrada.desde.toISOString()).toBe('2026-09-09T03:00:00.000Z');
    expect(entrada.hasta.toISOString()).toBe('2026-09-10T03:00:00.000Z');
  }, 30_000);

  it('un rango sin puntos → 200 con un PDF, y el informe recibe la serie vacía', async () => {
    const { db } = dbDe({ vehiculo: true, puntos: [] });
    const res = await (await buildApp(db)).request(`${BASE}/informe-recorrido?${DIA}`);
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(ultimaEntrada().puntos).toEqual([]);
    expect(ultimaEntrada().distanciaKm).toBe(0);
    expect(contador.add).toHaveBeenLastCalledWith(1, {
      resultado: 'sin_reportes',
      origen: 'empresa',
    });
  }, 30_000);

  it('más de 7 días → 400 rango_muy_amplio, sin leer nada', async () => {
    const { db, tablas } = dbDe({ vehiculo: true, puntos: filasDelDia() });
    const res = await (await buildApp(db)).request(
      `${BASE}/informe-recorrido?desde=2026-09-01T03:00:00.000Z&hasta=2026-09-08T04:00:01.000Z`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'rango_muy_amplio',
      code: 'rango_muy_amplio',
      max_dias: 7,
    });
    expect(tablas).toEqual([]);
  });

  it('7 días calendario se aceptan, también los que traen el día de 25 horas', async () => {
    const { db } = dbDe({ vehiculo: true, puntos: [] });
    const app = await buildApp(db);
    for (const rango of [
      'desde=2026-09-01T03:00:00.000Z&hasta=2026-09-08T03:00:00.000Z',
      // Del 1 al 8 de abril de 2027, de medianoche a medianoche en Chile: 169 horas.
      'desde=2027-04-01T03:00:00.000Z&hasta=2027-04-08T04:00:00.000Z',
    ]) {
      expect((await app.request(`${BASE}/informe-recorrido?${rango}`)).status).toBe(200);
    }
  }, 30_000);

  it('«hasta» anterior o igual a «desde» → 400 rango_invalido', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db)).request(
      `${BASE}/informe-recorrido?desde=2026-09-09T03:00:00.000Z&hasta=2026-09-09T03:00:00.000Z`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'rango_invalido', code: 'rango_invalido' });
    expect(tablas).toEqual([]);
  });

  it('sin fechas, o con una fecha mal escrita → 400', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const app = await buildApp(db);
    expect((await app.request(`${BASE}/informe-recorrido`)).status).toBe(400);
    expect(
      (await app.request(`${BASE}/informe-recorrido?desde=ayer&hasta=2026-09-10T03:00:00.000Z`))
        .status,
    ).toBe(400);
    expect(tablas).toEqual([]);
  });

  it('un vehículo de otra empresa responde igual que /traza, sin leer la telemetría', async () => {
    const { db, tablas } = dbDe({ vehiculo: false, puntos: filasDelDia() });
    const app = await buildApp(db);
    const informe = await app.request(`${BASE}/informe-recorrido?${DIA}`);
    const traza = await app.request(`${BASE}/traza?${DIA}`);
    expect(informe.status).toBe(404);
    expect(informe.status).toBe(traza.status);
    expect(await informe.json()).toEqual(await traza.json());
    expect(tablas).toEqual([vehicles, vehicles]);
  });

  it('un id que no es uuid → 404, sin consultar', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db)).request(
      `/vehiculos/no-es-uuid/informe-recorrido?${DIA}`,
    );
    expect(res.status).toBe(404);
    expect(tablas).toEqual([]);
  });

  it('sin sesión → 401', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db, false)).request(`${BASE}/informe-recorrido?${DIA}`);
    expect(res.status).toBe(401);
    expect(tablas).toEqual([]);
  });

  /**
   * D11 (ADR-102, punto 11): dentro de «Entrar como un usuario», la descarga
   * pide el permiso a la persona del personal que entró.
   */
  describe('dentro de «Entrar como un usuario»', () => {
    const personal = (rolPersonalBooster: string | null) => ({
      email: 'persona@boosterchile.invalid',
      isPlatformAdmin: true,
      status: 'activo',
      rolPersonalBooster,
    });

    it.each([
      ['con rol operaciones', personal('operaciones')],
      ['sin rol guardado', personal(null)],
      ['que ya no existe', undefined],
    ])('quien entró %s → 403 permiso_requerido, sin leer el camión', async (_caso, fila) => {
      const { db, tablas, filtros } = dbDe({
        vehiculo: true,
        puntos: filasDelDia(),
        impersonador: fila,
      });
      const res = await (await buildApp(db, true, ADMIN_ID)).request(
        `${BASE}/informe-recorrido?${DIA}`,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: 'permiso_requerido',
        code: 'permiso_requerido',
        permiso: 'descargar_informe_recorrido',
      });
      expect(tablas).toEqual([users]);
      expect(filtros[0]).toEqual([ADMIN_ID]);
      expect(contador.add).toHaveBeenLastCalledWith(1, {
        resultado: 'permiso_requerido',
        origen: 'empresa',
      });
    });

    it('quien entró con rol administrador → el PDF', async () => {
      const { db, tablas } = dbDe({
        vehiculo: true,
        puntos: [],
        impersonador: personal('administrador'),
      });
      const res = await (await buildApp(db, true, ADMIN_ID)).request(
        `${BASE}/informe-recorrido?${DIA}`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(tablas).toEqual([users, vehicles, telemetryPoints]);
    }, 30_000);

    it('un id de quien entró que no es uuid → 403, sin consultar', async () => {
      const { db, tablas } = dbDe({ vehiculo: true, impersonador: personal('administrador') });
      const res = await (await buildApp(db, true, 'no-es-uuid')).request(
        `${BASE}/informe-recorrido?${DIA}`,
      );
      expect(res.status).toBe(403);
      expect(tablas).toEqual([]);
    });

    it('un rango rechazado responde 400 antes de mirar el permiso', async () => {
      const { db, tablas } = dbDe({ vehiculo: true, impersonador: personal('operaciones') });
      const res = await (await buildApp(db, true, ADMIN_ID)).request(
        `${BASE}/informe-recorrido?desde=2026-09-09T03:00:00.000Z&hasta=2026-09-09T03:00:00.000Z`,
      );
      expect(res.status).toBe(400);
      expect(tablas).toEqual([]);
    });
  });
});
