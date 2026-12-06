import desviacionConContador from '@booster-ai/fuel-report/fixture-desviacion-con-contador';
import {
  desviacionGuardadaSchema,
  listaDesviacionesVehiculoSchema,
} from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { desviacionesCombustible, vehicles } from '../../src/db/schema.js';
import {
  ENTRADA_DESVIACION_DE_PRUEBA,
  desviacionDePrueba,
} from '../../src/services/desviacion-de-prueba.fixture.js';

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
const VEHICLE_ID = ENTRADA_DESVIACION_DE_PRUEBA.vehiculoId;
const DESVIACION_ID = ENTRADA_DESVIACION_DE_PRUEBA.id;
const LISTA = `/vehiculos/${VEHICLE_ID}/desviaciones`;
const INFORME = `${LISTA}/${DESVIACION_ID}/informe`;

const GUARDADA = desviacionGuardadaSchema.parse(desviacionConContador);

/** La fila de la tabla para una desviación guardada. */
function fila(extra: Record<string, unknown> = {}) {
  return {
    id: GUARDADA.id,
    vehiculoId: GUARDADA.vehiculo_id,
    inicio: new Date(GUARDADA.desde),
    fin: new Date(GUARDADA.hasta),
    estado: GUARDADA.estado,
    datos: GUARDADA.datos,
    evidencia: GUARDADA.evidencia,
    resolucion: null,
    causa: null,
    resueltaEn: null,
    resueltaPorNombre: null,
    ...extra,
  };
}

/**
 * Responde por tabla: el vehículo de la empresa y sus desviaciones guardadas.
 * Cualquier otra tabla (la telemetría o el análisis) hace fallar el test.
 */
function dbDe(opts: { vehiculo: boolean; filas?: unknown[] }) {
  const tablas: unknown[] = [];
  const select = vi.fn(() => ({
    from: (tabla: unknown) => {
      tablas.push(tabla);
      if (tabla === vehicles) {
        const filas = opts.vehiculo ? [{ id: VEHICLE_ID, patente: 'ABCD12' }] : [];
        return { where: () => ({ limit: async () => filas }) };
      }
      if (tabla === desviacionesCombustible) {
        const filas = opts.filas ?? [];
        const cadena = {
          leftJoin: () => cadena,
          where: () => cadena,
          orderBy: async () => filas,
          limit: async () => filas,
        };
        return cadena;
      }
      throw new Error('La ruta leyó una tabla que no debe leer.');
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

const SIN_CONFIRMAR = { estado: 'sin_confirmar' };
const RESUELTA = {
  estado: 'sin_confirmar',
  resolucion: 'explicada',
  causa: 'Lectura alta después de una carga parcial.',
  resueltaEn: new Date('2026-12-05T15:00:00Z'),
  resueltaPorNombre: 'Persona de Booster',
};

describe('la desviación de prueba', () => {
  it('el archivo del informe es lo que arma el servicio con la serie de prueba', () => {
    expect(GUARDADA).toEqual(desviacionDePrueba());
  });
});

describe('GET /vehiculos/:id/desviaciones', () => {
  it('lista las desviaciones que el cliente puede ver: confirmadas y resueltas por Booster (D1)', async () => {
    const { db, tablas } = dbDe({
      vehiculo: true,
      filas: [
        fila(),
        fila({ id: '44444444-4444-4444-8444-444444444444', ...SIN_CONFIRMAR }),
        fila({ id: '55555555-5555-4555-8555-555555555555', ...RESUELTA }),
        fila({ id: '66666666-6666-4666-8666-666666666666', estado: 'descartada' }),
      ],
    });
    const res = await (await buildApp(db)).request(LISTA);
    expect(res.status).toBe(200);
    const cuerpo = listaDesviacionesVehiculoSchema.parse(await res.json());
    expect(cuerpo.desviaciones.map((d) => [d.id, d.estado])).toEqual([
      [DESVIACION_ID, 'confirmada'],
      ['55555555-5555-4555-8555-555555555555', 'explicada'],
    ]);
    expect(cuerpo.desviaciones[0]).toEqual({
      id: DESVIACION_ID,
      desde: GUARDADA.desde,
      hasta: GUARDADA.hasta,
      lat: GUARDADA.datos.detalle.lat,
      lng: GUARDADA.datos.detalle.lng,
      lugar: 'Bodega Norte',
      baja_puntos: 11,
      faltante_l: GUARDADA.datos.detalle.faltante_l,
      tolerancia_l: GUARDADA.datos.detalle.tolerancia_l,
      estado: 'confirmada',
    });
    expect(tablas).toEqual([vehicles, desviacionesCombustible]);
  });

  it('sin desviaciones guardadas, una lista vacía', async () => {
    const res = await (await buildApp(dbDe({ vehiculo: true }).db)).request(LISTA);
    expect(await res.json()).toEqual({ desviaciones: [] });
  });

  it('un vehículo de otra empresa → 404, sin leer las desviaciones', async () => {
    const { db, tablas } = dbDe({ vehiculo: false, filas: [fila()] });
    const res = await (await buildApp(db)).request(LISTA);
    expect(res.status).toBe(404);
    expect(tablas).toEqual([vehicles]);
  });

  it('un id que no es uuid → 404, sin consultar', async () => {
    const { db, tablas } = dbDe({ vehiculo: true });
    const res = await (await buildApp(db)).request('/vehiculos/no-es-uuid/desviaciones');
    expect(res.status).toBe(404);
    expect(tablas).toEqual([]);
  });

  it('sin sesión → 401', async () => {
    const res = await (await buildApp(dbDe({ vehiculo: true }).db, false)).request(LISTA);
    expect(res.status).toBe(401);
  });
});

describe('GET /vehiculos/:id/desviaciones/:desviacionId/informe', () => {
  it('entrega el PDF desde la desviación guardada, sin leer el análisis ni la telemetría', async () => {
    const { db, tablas } = dbDe({ vehiculo: true, filas: [fila()] });
    const res = await (await buildApp(db)).request(INFORME);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="informe-desviacion-ABCD12-2026-11-04\.pdf"/,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(10_000);
    // Solo el vehículo y la desviación: el análisis de 30 días ya puede no tenerla.
    expect(tablas).toEqual([vehicles, desviacionesCombustible]);
  });

  it('una desviación resuelta por Booster también se descarga', async () => {
    const { db } = dbDe({ vehiculo: true, filas: [fila(RESUELTA)] });
    expect((await (await buildApp(db)).request(INFORME)).status).toBe(200);
  });

  it('una «por analizar» sin resolver → 404 para la empresa (D1)', async () => {
    const { db } = dbDe({ vehiculo: true, filas: [fila(SIN_CONFIRMAR)] });
    const res = await (await buildApp(db)).request(INFORME);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'desviacion_no_encontrada' });
  });

  it('una que el balance descartó → 404', async () => {
    const { db } = dbDe({ vehiculo: true, filas: [fila({ estado: 'descartada' })] });
    expect((await (await buildApp(db)).request(INFORME)).status).toBe(404);
  });

  it('una desviación que no existe, o cuya evidencia no valida → 404', async () => {
    expect((await (await buildApp(dbDe({ vehiculo: true }).db)).request(INFORME)).status).toBe(404);
    const rota = dbDe({ vehiculo: true, filas: [fila({ evidencia: { version: 99 } })] });
    expect((await (await buildApp(rota.db)).request(INFORME)).status).toBe(404);
  });

  it('un vehículo de otra empresa → 404, sin leer la desviación', async () => {
    const { db, tablas } = dbDe({ vehiculo: false, filas: [fila()] });
    const res = await (await buildApp(db)).request(INFORME);
    expect(res.status).toBe(404);
    expect(tablas).toEqual([vehicles]);
  });

  it('ids que no son uuid → 404, sin consultar', async () => {
    const { db, tablas } = dbDe({ vehiculo: true, filas: [fila()] });
    const app = await buildApp(db);
    expect((await app.request(`${LISTA}/no-es-uuid/informe`)).status).toBe(404);
    expect(
      (await app.request(`/vehiculos/no-es-uuid/desviaciones/${DESVIACION_ID}/informe`)).status,
    ).toBe(404);
    expect(tablas).toEqual([]);
  });

  it('sin sesión → 401', async () => {
    const { db } = dbDe({ vehiculo: true, filas: [fila()] });
    expect((await (await buildApp(db, false)).request(INFORME)).status).toBe(401);
  });
});
