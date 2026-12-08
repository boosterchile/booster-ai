import desviacionConContador from '@booster-ai/fuel-report/fixture-desviacion-con-contador';
import type { Logger } from '@booster-ai/logger';
import {
  desviacionGuardadaSchema,
  listaAnalisisCombustiblePlataformaSchema,
  listaDesviacionesPlataformaSchema,
} from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/desviacion-combustible-confiable` (plan, entrega 3a): el personal de
 * Booster ve el análisis de combustible de cada camión, con lo no confirmado.
 */
const ADMIN_EMAIL = 'dev@boosterchile.com';
const VEHICULO = '22222222-2222-4222-8222-222222222222';
const EMPRESA = '11111111-1111-4111-8111-111111111111';

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => logger,
} as never as Logger;

const listar = vi.fn();
vi.mock('../services/analisis-combustible.js', () => ({ listarAnalisisPlataforma: listar }));
const listarDesviaciones = vi.fn();
const leerDesviacion = vi.fn();
const resolver = vi.fn();
vi.mock('../services/desviaciones-combustible.js', async (original) => ({
  ...(await original<typeof import('../services/desviaciones-combustible.js')>()),
  listarDesviacionesPlataforma: listarDesviaciones,
  desviacionPlataforma: leerDesviacion,
  resolverDesviacion: resolver,
}));
const counterAdd = vi.fn();
vi.mock('../observability/business-metrics.js', () => ({
  getBusinessCounter: () => ({ add: counterAdd }),
}));

const db = {} as never;

async function app(usuario: { email: string } | null = { email: ADMIN_EMAIL }) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
  const mod = await import('./admin-combustible.js');
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (usuario) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: usuario.email },
      });
    }
    await next();
  });
  a.route('/', mod.createAdminCombustibleRoutes({ db, logger }));
  return a;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /admin/plataforma/combustible', () => {
  it('sin sesión responde 401 y no lee nada', async () => {
    const res = await (await app(null)).request('/');
    expect(res.status).toBe(401);
    expect(listar).not.toHaveBeenCalled();
  });

  it('una cuenta sin acceso al panel responde 403', async () => {
    const res = await (await app({ email: 'otra@empresa.cl' })).request('/');
    expect(res.status).toBe(403);
    expect(listar).not.toHaveBeenCalled();
  });

  it('el personal de Booster ve cada camión con su análisis, o null si no hay', async () => {
    listar.mockResolvedValue([
      {
        vehiculoId: VEHICULO,
        patente: 'KFKW23',
        empresaId: EMPRESA,
        empresaNombre: 'Transportes Uno',
        fuenteCombustibleCan: '83',
        analisis: null,
      },
    ]);
    const res = await (await app()).request('/');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(listaAnalisisCombustiblePlataformaSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      vehiculos: [
        {
          vehiculo_id: VEHICULO,
          patente: 'KFKW23',
          empresa: { id: EMPRESA, nombre: 'Transportes Uno' },
          fuente_combustible_can: '83',
          analisis: null,
        },
      ],
    });
    expect(listar).toHaveBeenCalledWith(db);
    expect(counterAdd).toHaveBeenCalledWith(1, { vista: 'plataforma' });
  });
});

const DESVIACION = desviacionGuardadaSchema.parse(desviacionConContador);
const BASE = '/desviaciones';
const INFORME = `${BASE}/${DESVIACION.id}/informe`;
const RESOLUCION = `${BASE}/${DESVIACION.id}/resolucion`;
const SIN_CONFIRMAR = { ...DESVIACION, estado: 'sin_confirmar' as const };
const CAUSA = 'Lectura alta después de una carga parcial.';

function post(_ruta: string, cuerpo: unknown) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  } satisfies RequestInit;
}

describe('GET /admin/plataforma/combustible/desviaciones', () => {
  it('sin acceso al panel no lee nada', async () => {
    expect((await (await app(null)).request(BASE)).status).toBe(401);
    expect((await (await app({ email: 'otra@empresa.cl' })).request(BASE)).status).toBe(403);
    expect(listarDesviaciones).not.toHaveBeenCalled();
  });

  it('lista todas las guardadas, también las «por analizar», con su resolución', async () => {
    const resuelta = {
      ...SIN_CONFIRMAR,
      id: '55555555-5555-4555-8555-555555555555',
      resolucion: {
        tipo: 'explicada' as const,
        causa: CAUSA,
        resuelta_en: '2026-12-05T15:00:00.000Z',
        resuelta_por: 'Persona de Booster',
      },
    };
    listarDesviaciones.mockResolvedValue([SIN_CONFIRMAR, resuelta]);
    const res = await (await app()).request(BASE);
    expect(res.status).toBe(200);
    const cuerpo = listaDesviacionesPlataformaSchema.parse(await res.json());
    expect(cuerpo.desviaciones.map((d) => [d.id, d.estado, d.resolucion?.causa ?? null])).toEqual([
      [DESVIACION.id, 'por_analizar', null],
      [resuelta.id, 'explicada', CAUSA],
    ]);
    expect(cuerpo.desviaciones[0]).toMatchObject({
      vehiculo_id: DESVIACION.vehiculo_id,
      desde: DESVIACION.desde,
      lugar: 'Bodega Norte',
      baja_puntos: 11,
    });
  });

  it('trae la marca de la que el método dejó de detectar; la vigente va sin marca', async () => {
    const marca = {
      tipo: 'retirada_por_metodo' as const,
      en: '2026-12-08T18:07:00.000Z',
      version_metodo: 10,
    };
    const retirada = {
      ...SIN_CONFIRMAR,
      id: '66666666-6666-4666-8666-666666666666',
      datos: { ...SIN_CONFIRMAR.datos, marca },
    };
    listarDesviaciones.mockResolvedValue([SIN_CONFIRMAR, retirada]);
    const res = await (await app()).request(BASE);
    const cuerpo = (await res.json()) as { desviaciones: { marca: unknown; estado: string }[] };
    expect(cuerpo.desviaciones.map((d) => d.marca)).toEqual([null, marca]);
    // La marca no cambia el estado: sigue «por analizar» hasta que Booster la resuelva.
    expect(cuerpo.desviaciones.map((d) => d.estado)).toEqual(['por_analizar', 'por_analizar']);
  });
});

describe('GET /admin/plataforma/combustible/desviaciones/:id/informe', () => {
  it('sin acceso al panel no lee nada', async () => {
    expect((await (await app(null)).request(INFORME)).status).toBe(401);
    expect((await (await app({ email: 'otra@empresa.cl' })).request(INFORME)).status).toBe(403);
    expect(leerDesviacion).not.toHaveBeenCalled();
  });

  it('Booster descarga también una «por analizar» sin resolver', async () => {
    leerDesviacion.mockResolvedValue({
      desviacion: SIN_CONFIRMAR,
      patente: 'ABCD12',
      empresa: 'Transportes de Prueba SpA',
    });
    const res = await (await app()).request(INFORME);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="informe-desviacion-ABCD12-2026-11-04\.pdf"/,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(leerDesviacion).toHaveBeenCalledWith(db, DESVIACION.id);
    expect(counterAdd).toHaveBeenCalledWith(1, { tipo: 'desviacion', resultado: 'descargado' });
  });

  it('una que no existe, o un id que no es uuid → 404', async () => {
    leerDesviacion.mockResolvedValue(null);
    const a = await app();
    expect((await a.request(INFORME)).status).toBe(404);
    expect((await a.request(`${BASE}/no-es-uuid/informe`)).status).toBe(404);
    expect(leerDesviacion).toHaveBeenCalledTimes(1);
  });
});

describe('POST /admin/plataforma/combustible/desviaciones/:id/resolucion', () => {
  const cuerpo = { resolucion: 'explicada', causa: `  ${CAUSA}  ` };

  it('sin acceso al panel no escribe', async () => {
    expect((await (await app(null)).request(RESOLUCION, post(RESOLUCION, cuerpo))).status).toBe(
      401,
    );
    expect(
      (
        await (
          await app({ email: 'otra@empresa.cl' })
        ).request(RESOLUCION, post(RESOLUCION, cuerpo))
      ).status,
    ).toBe(403);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('guarda la resolución con la causa, quién y cuándo, y devuelve la desviación resuelta', async () => {
    resolver.mockResolvedValue({
      ...SIN_CONFIRMAR,
      resolucion: {
        tipo: 'explicada',
        causa: CAUSA,
        resuelta_en: '2026-12-06T12:00:00.000Z',
        resuelta_por: 'Persona de Booster',
      },
    });
    const res = await (await app()).request(RESOLUCION, post(RESOLUCION, cuerpo));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      desviacion: { id: DESVIACION.id, estado: 'explicada', resolucion: { causa: CAUSA } },
    });
    expect(resolver).toHaveBeenCalledWith(db, {
      desviacionId: DESVIACION.id,
      resolucion: 'explicada',
      causa: CAUSA,
      usuarioId: 'admin-id',
      ahora: expect.any(Date),
    });
    expect(counterAdd).toHaveBeenCalledWith(1, { resolucion: 'explicada', resultado: 'resuelta' });
  });

  it('una causa corta, una resolución desconocida o un cuerpo que no es JSON → 400', async () => {
    const a = await app();
    for (const malo of [
      { resolucion: 'explicada', causa: 'corta' },
      { resolucion: 'descartada', causa: CAUSA },
      { resolucion: 'confirmada' },
    ]) {
      expect((await a.request(RESOLUCION, post(RESOLUCION, malo))).status).toBe(400);
    }
    expect(
      (await a.request(RESOLUCION, { ...post(RESOLUCION, {}), body: 'no es json' })).status,
    ).toBe(400);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('una desviación que no existe, o un id que no es uuid → 404', async () => {
    resolver.mockResolvedValue(null);
    const a = await app();
    expect((await a.request(RESOLUCION, post(RESOLUCION, cuerpo))).status).toBe(404);
    expect(
      (await a.request(`${BASE}/no-es-uuid/resolucion`, post(RESOLUCION, cuerpo))).status,
    ).toBe(404);
    expect(resolver).toHaveBeenCalledTimes(1);
  });
});
