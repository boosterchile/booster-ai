import type { Logger } from '@booster-ai/logger';
import { listaAnalisisCombustiblePlataformaSchema } from '@booster-ai/shared-schemas';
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
