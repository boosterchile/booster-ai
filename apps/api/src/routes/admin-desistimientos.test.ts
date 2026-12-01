import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Panel de plataforma de desistimientos
 * (`.specs/asignacion-el-generador-elige`, frente 4, decisiones 7 y 8).
 */
const ADMIN_EMAIL = 'dev@boosterchile.com';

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
const resolver = vi.fn();
const evidencia = vi.fn();
vi.mock('../services/desistimiento-transportista.js', () => ({
  listarDesistimientosPlataforma: listar,
  resolverDesistimiento: resolver,
  evidenciaDeDesistimiento: evidencia,
}));
const leer = vi.fn();
vi.mock('../services/almacen-evidencia-entrega.js', () => ({ leerFotoEntrega: leer }));
const counterAdd = vi.fn();
vi.mock('../observability/business-metrics.js', () => ({
  getBusinessCounter: () => ({ add: counterAdd }),
}));

const db = {} as never;

async function app(
  usuario: { email: string } | null = { email: ADMIN_EMAIL },
  evidenceBucket: string | undefined = 'file:/tmp/evidencia',
) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
  const mod = await import('./admin-desistimientos.js');
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (usuario) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: usuario.email },
      });
    }
    await next();
  });
  a.route('/', mod.createAdminDesistimientosRoutes({ db, logger, evidenceBucket }));
  return a;
}

const resolverPost = (a: Hono, body: unknown) =>
  a.request('/des-1/resolver', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /admin/plataforma/desistimientos', () => {
  it('sin sesión responde 401 y una cuenta sin acceso, 403', async () => {
    expect((await (await app(null)).request('/')).status).toBe(401);
    expect((await (await app({ email: 'otra@empresa.cl' })).request('/')).status).toBe(403);
    expect(listar).not.toHaveBeenCalled();
  });

  it('entrega los desistimientos con su causa y las suspensiones vigentes', async () => {
    listar.mockResolvedValue({
      desistimientos: [
        {
          id: 'des-1',
          tripId: 'trip-1',
          trackingCode: 'BOO-DES001',
          origen: 'Coquimbo',
          destino: 'La Serena',
          empresaId: 'emp-t',
          empresaNombre: 'Transportes Uno',
          desistidoEn: new Date('2026-12-01T10:00:00.000Z'),
          tardio: true,
          noPresentacion: false,
          causa: 'corte_de_ruta',
          causaDetalle: 'Ruta 5 cortada',
          tieneEvidencia: true,
          resolucion: 'pendiente',
          resueltoEn: null,
        },
      ],
      suspensiones: [
        {
          empresaId: 'emp-s',
          empresaNombre: 'Transportes Dos',
          hasta: new Date('2026-12-08T10:00:00.000Z'),
        },
      ],
    });
    const res = await (await app()).request('/');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      desistimientos: [
        {
          id: 'des-1',
          tracking_code: 'BOO-DES001',
          origen: 'Coquimbo',
          destino: 'La Serena',
          empresa: { id: 'emp-t', nombre: 'Transportes Uno' },
          desistido_en: '2026-12-01T10:00:00.000Z',
          tardio: true,
          no_presentacion: false,
          causa: 'corte_de_ruta',
          causa_detalle: 'Ruta 5 cortada',
          tiene_respaldo: true,
          resolucion: 'pendiente',
          resuelto_en: null,
        },
      ],
      suspensiones: [
        { empresa: { id: 'emp-s', nombre: 'Transportes Dos' }, hasta: '2026-12-08T10:00:00.000Z' },
      ],
    });
  });
});

describe('POST /admin/plataforma/desistimientos/:id/resolver', () => {
  it('una cuenta sin acceso no resuelve (403)', async () => {
    const res = await resolverPost(await app({ email: 'otra@empresa.cl' }), {
      resolucion: 'acreditada',
    });
    expect(res.status).toBe(403);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('una resolución desconocida es un 400', async () => {
    const res = await resolverPost(await app(), { resolucion: 'tal_vez' });
    expect(res.status).toBe(400);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('acredita la causa y devuelve la suspensión recalculada', async () => {
    resolver.mockResolvedValue({
      ok: true,
      empresaId: 'emp-t',
      tripId: 'trip-1',
      resolucion: 'acreditada',
      suspension: { hasta: null, revision: false, puntos: 0 },
    });
    const res = await resolverPost(await app(), { resolucion: 'acreditada' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      resolucion: 'acreditada',
      suspension: { hasta: null, en_revision: false, puntos: 0 },
    });
    expect(resolver).toHaveBeenCalledWith(expect.anything(), {
      desistimientoId: 'des-1',
      adminUserId: 'admin-id',
      resolucion: 'acreditada',
    });
    expect(counterAdd).toHaveBeenCalledWith(1, { resolucion: 'acreditada' });
  });

  it('uno inexistente es 404 y uno ya resuelto, 409', async () => {
    resolver.mockResolvedValueOnce({ ok: false, code: 'desistimiento_not_found' });
    expect((await resolverPost(await app(), { resolucion: 'rechazada' })).status).toBe(404);
    resolver.mockResolvedValueOnce({ ok: false, code: 'no_resoluble' });
    expect((await resolverPost(await app(), { resolucion: 'rechazada' })).status).toBe(409);
  });
});

describe('GET /admin/plataforma/desistimientos/:id/evidencia', () => {
  it('una cuenta sin acceso no la lee (403)', async () => {
    const res = await (await app({ email: 'otra@empresa.cl' })).request('/des-1/evidencia');
    expect(res.status).toBe(403);
    expect(evidencia).not.toHaveBeenCalled();
  });

  it('sin respaldo, o sin bucket, responde 404', async () => {
    evidencia.mockResolvedValueOnce(null);
    expect((await (await app()).request('/des-1/evidencia')).status).toBe(404);
    evidencia.mockResolvedValueOnce('file:/tmp/evidencia/desistimientos/des-1/a.jpg');
    expect((await (await app(undefined, '')).request('/des-1/evidencia')).status).toBe(404);
    expect(leer).not.toHaveBeenCalled();
  });

  it('entrega la imagen sin caché, leyendo solo de la carpeta de desistimientos', async () => {
    evidencia.mockResolvedValue('file:/tmp/evidencia/desistimientos/des-1/a.jpg');
    leer.mockResolvedValue({ buffer: Buffer.from([1, 2, 3]), mime: 'image/jpeg' });
    const res = await (await app()).request('/des-1/evidencia');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(leer).toHaveBeenCalledWith({
      bucket: 'file:/tmp/evidencia',
      uri: 'file:/tmp/evidencia/desistimientos/des-1/a.jpg',
      carpeta: 'desistimientos',
    });
  });
});
