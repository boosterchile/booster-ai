/**
 * Rutas de mensajes cortos (`.specs/mensajes-cortos-conductor`): la pública
 * de quien recibe y las del conductor. El servicio tiene sus propios tests.
 */
import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

const resolverToken = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/get-public-tracking.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/get-public-tracking.js')>()),
  resolverAsignacionPorToken: resolverToken,
}));
const enviar = vi.hoisted(() => vi.fn());
const listar = vi.hoisted(() => vi.fn());
const marcar = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/mensajes-cortos.js', () => ({
  enviarMensajeCorto: enviar,
  listarMensajesCortos: listar,
  marcarMensajesLeidos: marcar,
}));

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

const TOKEN = '550e8400-e29b-41d4-a716-446655440000';
const ASSIGNMENT_ID = 'a-msg-1';
const CONDUCTOR = 'user-conductor';
const EMPRESA = 'emp-transportista';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /public/tracking/:token/mensajes', () => {
  async function app() {
    const { createPublicTrackingRoutes } = await import('../../src/routes/public-tracking.js');
    const a = new Hono();
    a.route('/public/tracking', createPublicTrackingRoutes({ db: {} as never, logger }));
    return a;
  }
  const mandar = async (body: unknown, token = TOKEN) =>
    (await app()).request(`/public/tracking/${token}/mensajes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('envía el mensaje como «destinatario», sin usuario', async () => {
    resolverToken.mockResolvedValue({ assignmentId: ASSIGNMENT_ID });
    enviar.mockResolvedValue({ ok: true, id: 'm1', creadoEn: new Date() });
    const res = await mandar({ codigo: 'recibo_hasta', hora: '18:00' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(enviar).toHaveBeenCalledWith(
      expect.objectContaining({
        assignmentId: ASSIGNMENT_ID,
        remitente: 'destinatario',
        codigo: 'recibo_hasta',
        hora: '18:00',
        userId: null,
      }),
    );
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('token inexistente o vencido → 404 neutro, sin tocar el servicio', async () => {
    resolverToken.mockResolvedValue(null);
    const res = await mandar({ codigo: 'porton_trasero' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
    expect(enviar).not.toHaveBeenCalled();
  });

  it('texto libre o código desconocido → 400, sin resolver el token', async () => {
    for (const body of [
      { codigo: 'porton_trasero', texto: 'ven rápido' },
      { codigo: 'lo_que_sea' },
      { codigo: 'recibo_hasta', hora: '18:07' },
    ]) {
      expect((await mandar(body)).status).toBe(400);
    }
    expect(resolverToken).not.toHaveBeenCalled();
  });

  it('viaje cerrado → 409; límite → 429', async () => {
    resolverToken.mockResolvedValue({ assignmentId: ASSIGNMENT_ID });
    enviar.mockResolvedValueOnce({ ok: false, code: 'viaje_cerrado' });
    expect((await mandar({ codigo: 'porton_trasero' })).status).toBe(409);
    enviar.mockResolvedValueOnce({ ok: false, code: 'limite_mensajes' });
    const res = await mandar({ codigo: 'porton_trasero' });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'limite_mensajes' });
  });

  it('la respuesta no trae nada del conductor ni del mensaje', async () => {
    resolverToken.mockResolvedValue({ assignmentId: ASSIGNMENT_ID });
    enviar.mockResolvedValue({ ok: true, id: 'm1', creadoEn: new Date() });
    const texto = await (await mandar({ codigo: 'porton_trasero' })).text();
    expect(texto).toBe('{"ok":true}');
  });
});

describe('mensajes cortos del conductor', () => {
  function makeDb(fila: unknown) {
    const chain: Record<string, unknown> = {
      from: vi.fn(() => chain),
      where: vi.fn(() => chain),
      limit: vi.fn(async () => (fila ? [fila] : [])),
    };
    return { select: vi.fn(() => chain) };
  }
  const ctx = (userId: string, role = 'conductor', empresa = EMPRESA) =>
    JSON.stringify({
      user: { id: userId },
      activeMembership: {
        empresa: { id: empresa, isTransportista: true, status: 'activa' },
        membership: { role },
      },
    });
  async function app(fila: unknown) {
    const { createAssignmentsRoutes } = await import('../../src/routes/assignments.js');
    const a = new Hono();
    a.use('/assignments/*', async (c, next) => {
      const h = c.req.header('x-test-userctx');
      if (h) {
        c.set('userContext', JSON.parse(h));
      }
      await next();
    });
    a.route(
      '/assignments',
      createAssignmentsRoutes({ db: makeDb(fila) as never, logger, geofenceRadiusM: 150 }),
    );
    return a;
  }
  const fila = { driverUserId: CONDUCTOR, empresaId: EMPRESA };
  const MENSAJE = {
    id: 'm1',
    remitente: 'destinatario',
    codigo: 'porton_trasero',
    hora: null,
    texto: 'Recibo por el portón de atrás.',
    creado_en: '2026-11-30T15:00:00.000Z',
    leido_en: null,
  };

  it('GET: el conductor asignado y quien gestiona la empresa leen los mensajes', async () => {
    listar.mockResolvedValue([MENSAJE]);
    for (const quien of [ctx(CONDUCTOR), ctx('user-dueno', 'dueno')]) {
      const res = await (await app(fila)).request(`/assignments/${ASSIGNMENT_ID}/mensajes-cortos`, {
        headers: { 'x-test-userctx': quien },
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ mensajes: [MENSAJE] });
    }
  });

  it('GET: otra empresa → 403; asignación inexistente → 404; sin sesión → 401', async () => {
    const otra = await (await app(fila)).request(`/assignments/${ASSIGNMENT_ID}/mensajes-cortos`, {
      headers: { 'x-test-userctx': ctx('otro', 'dueno', 'otra-empresa') },
    });
    expect(otra.status).toBe(403);
    const nada = await (await app(null)).request(`/assignments/${ASSIGNMENT_ID}/mensajes-cortos`, {
      headers: { 'x-test-userctx': ctx(CONDUCTOR) },
    });
    expect(nada.status).toBe(404);
    expect(
      (await (await app(fila)).request(`/assignments/${ASSIGNMENT_ID}/mensajes-cortos`)).status,
    ).toBe(401);
    expect(listar).not.toHaveBeenCalled();
  });

  const leidos = async (userCtx: string, body: unknown, f: unknown = fila) =>
    (await app(f)).request(`/assignments/${ASSIGNMENT_ID}/mensajes-cortos/leidos`, {
      method: 'POST',
      headers: { 'x-test-userctx': userCtx, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const ID = '7f1c2d3e-4a5b-4c6d-8e7f-001122334455';

  it('POST leidos: el conductor asignado marca los de su viaje', async () => {
    const res = await leidos(ctx(CONDUCTOR), { ids: [ID] });
    expect(res.status).toBe(200);
    expect(marcar).toHaveBeenCalledWith(
      expect.objectContaining({ assignmentId: ASSIGNMENT_ID, ids: [ID] }),
    );
  });

  it('POST leidos: quien no conduce → 403; ids inválidos → 400; inexistente → 404', async () => {
    expect((await leidos(ctx('user-dueno', 'dueno'), { ids: [ID] })).status).toBe(403);
    expect((await leidos(ctx(CONDUCTOR), { ids: ['no-uuid'] })).status).toBe(400);
    expect((await leidos(ctx(CONDUCTOR), { ids: [] })).status).toBe(400);
    expect((await leidos(ctx(CONDUCTOR), { ids: [ID] }, null)).status).toBe(404);
    expect(marcar).not.toHaveBeenCalled();
  });
});
