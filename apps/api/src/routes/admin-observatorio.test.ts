import type { Logger } from '@booster-ai/logger';
import { UMBRAL_ANONIMATO } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObservatorioRegion } from '../services/observatorio/bigquery.js';

/**
 * Observatorio urbano, vista interna (T10-24). `.specs/frente10-panel-pendientes`
 * criterio 7: los datos se muestran desde 1 camión (ADR-096) y nunca sale un
 * vehículo ni un viaje por separado.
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

const counterAdd = vi.fn();
vi.mock('../observability/business-metrics.js', () => ({
  getBusinessCounter: () => ({ add: counterAdd }),
}));

const fila = (vehiculos: unknown, extra: Record<string, unknown> = {}) => ({
  mes: '2026-11',
  comuna: 'Coquimbo',
  viajes: 3,
  vehiculos,
  ...extra,
});

function datos(parcial: Partial<ObservatorioRegion> = {}): ObservatorioRegion {
  return {
    region: 'IV',
    k_min_vehiculos: UMBRAL_ANONIMATO,
    franjas: [],
    emisiones: [],
    od: [],
    activos: [],
    ...parcial,
  } as ObservatorioRegion;
}

async function app(
  lector: { porRegion: (region: string) => Promise<ObservatorioRegion> } | null,
  usuario: { email: string } | null = { email: ADMIN_EMAIL },
) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
  const mod = await import('./admin-observatorio.js');
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (usuario) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: usuario.email },
      });
    }
    await next();
  });
  a.route('/', mod.createAdminObservatorioRoutes({ logger, lector }));
  return a;
}

describe('GET /admin/observatorio/:region', () => {
  beforeEach(() => {
    counterAdd.mockClear();
  });

  it('sin sesión → 401; quien no es del panel → 403', async () => {
    const porRegion = vi.fn(async () => datos());
    expect((await (await app({ porRegion }, null)).request('/IV')).status).toBe(401);
    expect(
      (await (await app({ porRegion }, { email: 'otra@empresa.cl' })).request('/IV')).status,
    ).toBe(403);
    expect(porRegion).not.toHaveBeenCalled();
  });

  it('región que no es un código romano → 400', async () => {
    const porRegion = vi.fn(async () => datos());
    const res = await (await app({ porRegion })).request('/coquimbo');
    expect(res.status).toBe(400);
    expect(porRegion).not.toHaveBeenCalled();
  });

  it('sin dataset configurado → 503', async () => {
    const res = await (await app(null)).request('/IV');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'observatorio_no_configurado' });
  });

  it('muestra datos desde 1 camión', async () => {
    expect(UMBRAL_ANONIMATO).toBe(1);
    const porRegion = vi.fn(async () =>
      datos({
        activos: [fila(1)] as never,
        od: [fila(1, { origen_region: 'IV', destino_region: 'V' })] as never,
      }),
    );
    const res = await (await app({ porRegion })).request('/IV');
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as Record<string, unknown[]>;
    expect(cuerpo.k_min_vehiculos).toBe(1);
    expect(cuerpo.activos).toEqual([fila(1)]);
    expect(cuerpo.od).toHaveLength(1);
    expect(porRegion).toHaveBeenCalledWith('IV');
    expect(counterAdd).toHaveBeenCalledWith(1, { audiencia: 'platform_admin' });
  });

  it('descarta el grupo sin camiones y quita cualquier identificador individual', async () => {
    const porRegion = vi.fn(async () =>
      datos({
        activos: [
          fila(0),
          fila(undefined),
          fila(2, { vehiculo_id: 'v-1', viaje_id: 't-1' }),
        ] as never,
      }),
    );
    const cuerpo = (await (await (await app({ porRegion })).request('/IV')).json()) as {
      activos: unknown[];
    };
    expect(cuerpo.activos).toEqual([fila(2)]);
  });
});
