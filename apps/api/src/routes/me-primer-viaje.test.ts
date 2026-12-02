import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client.js';
import type { primerViajeDeEmpresa } from '../services/primer-viaje.js';
import { createMePrimerViajeRoutes } from './me-primer-viaje.js';

const EMPRESA = 'e0000000-0000-4000-8000-000000000001';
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

type Leer = typeof primerViajeDeEmpresa;

function appCon(opts: {
  leer: Leer;
  contexto?: 'sin-sesion' | 'sin-empresa' | 'empresa';
  roles?: { isTransportista: boolean; isGeneradorCarga: boolean };
}) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (opts.contexto !== 'sin-sesion') {
      c.set('userContext', {
        user: { id: 'u-1' },
        memberships: [],
        activeMembership: {
          membership: {
            id: 'm-1',
            role: 'dueno',
            empresaId: opts.contexto === 'sin-empresa' ? null : EMPRESA,
          },
          empresa: {
            id: EMPRESA,
            ...(opts.roles ?? { isTransportista: true, isGeneradorCarga: false }),
          },
        },
        impersonatedBy: null,
      } as never);
    }
    await next();
  });
  app.route(
    '/me/primer-viaje',
    createMePrimerViajeRoutes({ db: {} as Db, logger, leer: opts.leer }),
  );
  return app;
}

describe('GET /me/primer-viaje', () => {
  it('devuelve los pasos de la empresa de la membresía activa', async () => {
    const leer = vi.fn<Leer>(async () => ({
      tipo: 'transportista',
      pasos: [
        { clave: 'camion', hecho: true },
        { clave: 'conductor', hecho: false },
        { clave: 'viaje', hecho: false },
        { clave: 'certificado', hecho: false },
      ],
      completo: false,
    }));
    const res = await appCon({ leer }).request('/me/primer-viaje');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tipo: string; completo: boolean; pasos: unknown[] };
    expect(body.tipo).toBe('transportista');
    expect(body.completo).toBe(false);
    expect(body.pasos).toHaveLength(4);
    expect(leer).toHaveBeenCalledWith(
      expect.objectContaining({
        empresa: { id: EMPRESA, isTransportista: true, isGeneradorCarga: false },
      }),
    );
  });

  it('sin sesión responde 401 y no lee la base', async () => {
    const leer = vi.fn<Leer>();
    const res = await appCon({ leer, contexto: 'sin-sesion' }).request('/me/primer-viaje');
    expect(res.status).toBe(401);
    expect(leer).not.toHaveBeenCalled();
  });

  it('una membresía sin empresa responde 403', async () => {
    const leer = vi.fn<Leer>();
    const res = await appCon({ leer, contexto: 'sin-empresa' }).request('/me/primer-viaje');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', code: 'no_es_empresa' });
    expect(leer).not.toHaveBeenCalled();
  });

  it('una empresa que no opera responde 403', async () => {
    const leer = vi.fn<Leer>(async () => null);
    const res = await appCon({
      leer,
      roles: { isTransportista: false, isGeneradorCarga: false },
    }).request('/me/primer-viaje');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', code: 'empresa_sin_operacion' });
  });
});
