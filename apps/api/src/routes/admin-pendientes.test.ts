import type { Logger } from '@booster-ai/logger';
import { TIPOS_PENDIENTE_PANEL } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/frente10-panel-pendientes` criterio 2: los pendientes del panel,
 * solo para quien tiene acceso al panel de plataforma.
 */
const ADMIN_EMAIL = 'dev@boosterchile.com';

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never as Logger;

const PENDIENTES = {
  calculado_en: '2026-12-07T12:00:00.000Z',
  pendientes: TIPOS_PENDIENTE_PANEL.map((tipo) => ({
    tipo,
    cantidad: tipo === 'solicitudes_acceso' ? 2 : 0,
    desde: tipo === 'solicitudes_acceso' ? '2026-12-01T12:00:00.000Z' : null,
    vence_en: null,
    origen_proximo: null,
  })),
};
const leer = vi.fn(async (): Promise<unknown> => PENDIENTES);
vi.mock('../services/pendientes-panel.js', () => ({ pendientesPanel: leer }));
const counterAdd = vi.fn();
vi.mock('../observability/business-metrics.js', () => ({
  getBusinessCounter: () => ({ add: counterAdd }),
}));

async function app(usuario: { email: string } | null = { email: ADMIN_EMAIL }) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
  const mod = await import('./admin-pendientes.js');
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (usuario) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: usuario.email },
      });
    }
    await next();
  });
  a.route('/', mod.createAdminPendientesRoutes({ db: {} as never, logger }));
  a.onError((_err, c) => c.json({ error: 'interno' }, 500));
  return a;
}

describe('GET /admin/plataforma/pendientes', () => {
  beforeEach(() => {
    leer.mockClear();
    leer.mockResolvedValue(PENDIENTES);
    counterAdd.mockClear();
  });

  it('sin sesión → 401', async () => {
    const res = await (await app(null)).request('/');
    expect(res.status).toBe(401);
    expect(leer).not.toHaveBeenCalled();
  });

  it('quien no es del panel → 403', async () => {
    const res = await (await app({ email: 'otra@empresa.cl' })).request('/');
    expect(res.status).toBe(403);
    expect(leer).not.toHaveBeenCalled();
  });

  it('personal de Booster: una entrada por tipo, con cantidad y antigüedad', async () => {
    const res = await (await app()).request('/');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PENDIENTES);
    expect(counterAdd).toHaveBeenCalledWith(1);
  });

  it('una respuesta del servicio fuera del contrato no sale', async () => {
    leer.mockResolvedValue({ calculado_en: 'x', pendientes: [{ tipo: 'otro', cantidad: -1 }] });
    const res = await (await app()).request('/');
    expect(res.status).toBe(500);
  });
});
