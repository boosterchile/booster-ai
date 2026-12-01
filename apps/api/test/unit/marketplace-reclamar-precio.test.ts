import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client.js';

/**
 * `POST /marketplace/viajes/:viajeId/reclamar` con precio (ADR-095 §3;
 * `.specs/asignacion-el-generador-elige`, frente 6). El servicio se prueba
 * contra Postgres real en `test/integration/pido-ofertas.integration.test.ts`;
 * acá, el cuerpo opcional y los códigos de respuesta.
 */
const reclamarMock = vi.fn();
vi.mock('../../src/services/reclamar-viaje.js', () => ({
  reclamarViaje: (...a: unknown[]) => reclamarMock(...a),
  EmpresaNoTransportistaError: class extends Error {},
  PrecioReclamoInvalidoError: class extends Error {},
  ViajeNoReclamableError: class extends Error {},
  ZonaNoCubreError: class extends Error {},
}));

const noop = (): undefined => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

const { PrecioDeOfertaError } = await import('../../src/services/offer-actions.js');

async function reclamar(init: RequestInit = {}) {
  const { createMarketplaceReclamarRoutes } = await import(
    '../../src/routes/marketplace-reclamar.js'
  );
  const hono = new Hono();
  hono.use('/marketplace/*', async (c, next) => {
    const empresa = { id: 'emp-t', isTransportista: true, status: 'activa' };
    const membership = { role: 'dueno' };
    c.set('userContext', {
      user: { id: 'user-1' },
      memberships: [{ membership, empresa }],
      activeMembership: { membership, empresa },
    } as never);
    await next();
  });
  hono.route('/marketplace', createMarketplaceReclamarRoutes({ db: {} as Db, logger }));
  return await hono.request('/marketplace/viajes/trip-1/reclamar', { method: 'POST', ...init });
}

const conJson = (cuerpo: string): RequestInit => ({
  headers: { 'content-type': 'application/json' },
  body: cuerpo,
});

const postulada = {
  origen: 'reclamo',
  postulada: true,
  tripId: 'trip-1',
  offer: { id: 'off-1', status: 'postulada', respondedAt: new Date('2026-12-01T12:00:00Z') },
};

beforeEach(() => {
  reclamarMock.mockReset();
});

describe('reclamar una carga abierta con precio', () => {
  it('sin cuerpo sigue valiendo y no lleva precio', async () => {
    reclamarMock.mockResolvedValueOnce(postulada);
    expect((await reclamar()).status).toBe(200);
    expect(reclamarMock.mock.lastCall?.[0]).toMatchObject({
      tripId: 'trip-1',
      empresaId: 'emp-t',
      precioNetoClp: undefined,
    });
  });

  it('el precio del cuerpo llega al servicio', async () => {
    reclamarMock.mockResolvedValueOnce(postulada);
    const res = await reclamar(conJson(JSON.stringify({ precio_neto_clp: 80_000 })));
    expect(res.status).toBe(200);
    expect(reclamarMock.mock.lastCall?.[0]).toMatchObject({ precioNetoClp: 80_000 });
  });

  it.each(['{', '{"precio_neto_clp":0}', '{"precio_neto_clp":"80000"}', '{"precio_neto_clp":1.5}'])(
    '400 con el cuerpo %s, sin llamar al servicio',
    async (cuerpo) => {
      expect((await reclamar(conJson(cuerpo))).status).toBe(400);
      expect(reclamarMock).not.toHaveBeenCalled();
    },
  );

  it('422 si falta el precio en una carga que pide ofertas', async () => {
    reclamarMock.mockRejectedValueOnce(new PrecioDeOfertaError('falta_precio'));
    const res = await reclamar();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'falta_precio', code: 'falta_precio' });
  });

  it('422 sobre el máximo, con el tope que ve el transportista', async () => {
    reclamarMock.mockRejectedValueOnce(new PrecioDeOfertaError('oferta_sobre_el_maximo', 95_000));
    const res = await reclamar(conJson(JSON.stringify({ precio_neto_clp: 99_000 })));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'oferta_sobre_el_maximo',
      maximo_a_recibir_clp: 95_000,
    });
  });
});
