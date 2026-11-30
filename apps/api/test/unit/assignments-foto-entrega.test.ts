/**
 * Foto de la entrega (`.specs/foto-entrega/`): subida por el conductor
 * asignado y lectura por la transportista. Usa el backend de disco del
 * almacén, que es el mismo camino que la prueba E2E.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

const dir = mkdtempSync(path.join(tmpdir(), 'foto-entrega-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => logger,
} as never;

const ASSIGNMENT_ID = 'a-foto-1';
const CONDUCTOR = 'user-conductor';
const EMPRESA = 'emp-transportista';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]);

function makeDb(selects: unknown[][]) {
  const cola = [...selects];
  const sets: Array<Record<string, unknown>> = [];
  const chain: Record<string, unknown> = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    innerJoin: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    limit: vi.fn(async () => cola.shift() ?? []),
  };
  return {
    sets,
    select: vi.fn(() => chain),
    update: vi.fn(() => ({
      set: vi.fn((v: Record<string, unknown>) => {
        sets.push(v);
        return { where: vi.fn(async () => undefined) };
      }),
    })),
  };
}

const ctx = (userId: string, role = 'conductor', empresa = EMPRESA) =>
  JSON.stringify({
    user: { id: userId },
    activeMembership: {
      empresa: { id: empresa, isTransportista: true, status: 'activa' },
      membership: { role },
    },
  });

async function buildApp(db: unknown, bucket: string | undefined = `file:${dir}`) {
  const { createAssignmentsRoutes } = await import('../../src/routes/assignments.js');
  const app = new Hono();
  app.use('/assignments/*', async (c, next) => {
    const h = c.req.header('x-test-userctx');
    if (h) {
      c.set('userContext', JSON.parse(h));
    }
    await next();
  });
  app.route(
    '/assignments',
    createAssignmentsRoutes({
      db: db as never,
      logger,
      geofenceRadiusM: 150,
      deliveryEvidenceBucket: bucket,
    }),
  );
  return app;
}

function subir(app: Hono, userCtx: string | null, archivo?: { bytes: Uint8Array; type: string }) {
  const form = new FormData();
  if (archivo) {
    form.set('file', new File([archivo.bytes], 'entrega', { type: archivo.type }));
  }
  return app.request(`/assignments/${ASSIGNMENT_ID}/evidencia-entrega/foto`, {
    method: 'POST',
    headers: userCtx ? { 'x-test-userctx': userCtx } : {},
    body: form,
  });
}

const abierta = { driverUserId: CONDUCTOR, status: 'recogido', deliveredAt: null };

describe('POST /assignments/:id/evidencia-entrega/foto', () => {
  it('sin sesión → 401', async () => {
    const app = await buildApp(makeDb([]));
    expect((await subir(app, null, { bytes: JPEG, type: 'image/jpeg' })).status).toBe(401);
  });

  it('asignación inexistente → 404', async () => {
    const app = await buildApp(makeDb([[]]));
    expect((await subir(app, ctx(CONDUCTOR), { bytes: JPEG, type: 'image/jpeg' })).status).toBe(
      404,
    );
  });

  it('quien no conduce el viaje → 403, aunque sea dueño de la empresa', async () => {
    const db = makeDb([[abierta]]);
    const app = await buildApp(db);
    const res = await subir(app, ctx('user-dueno', 'dueno'), { bytes: JPEG, type: 'image/jpeg' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'not_assigned_driver' });
    expect(db.sets).toEqual([]);
  });

  it('el conductor asignado sube un JPEG: queda guardado y referenciado', async () => {
    const db = makeDb([[abierta]]);
    const app = await buildApp(db);
    const res = await subir(app, ctx(CONDUCTOR), { bytes: JPEG, type: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(db.sets).toHaveLength(1);
    expect(String(db.sets[0]?.deliveryEvidenceUrl)).toMatch(
      new RegExp(`^file:${dir}/entregas/${ASSIGNMENT_ID}/[0-9a-f-]{36}\\.jpg$`),
    );
  });

  it('un archivo que dice ser JPEG y no lo es → 400 mime_mismatch', async () => {
    const db = makeDb([[abierta]]);
    const app = await buildApp(db);
    const res = await subir(app, ctx(CONDUCTOR), {
      bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]),
      type: 'image/jpeg',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'mime_mismatch' });
    expect(db.sets).toEqual([]);
  });

  it('un PDF no es una foto → 400 mime_not_allowed', async () => {
    const app = await buildApp(makeDb([[abierta]]));
    const res = await subir(app, ctx(CONDUCTOR), {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      type: 'application/pdf',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'mime_not_allowed' });
  });

  it('más de 8 MB → 413', async () => {
    const grande = new Uint8Array(8 * 1024 * 1024 + 1);
    grande.set(JPEG);
    const app = await buildApp(makeDb([[abierta]]));
    const res = await subir(app, ctx(CONDUCTOR), { bytes: grande, type: 'image/jpeg' });
    expect(res.status).toBe(413);
  });

  it('sin archivo → 400 file_missing', async () => {
    const app = await buildApp(makeDb([[abierta]]));
    const res = await subir(app, ctx(CONDUCTOR));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'file_missing' });
  });

  it('entregada hace más de 30 minutos → 409 entrega_cerrada', async () => {
    const app = await buildApp(
      makeDb([
        [
          {
            driverUserId: CONDUCTOR,
            status: 'entregado',
            deliveredAt: new Date(Date.now() - 31 * 60_000),
          },
        ],
      ]),
    );
    const res = await subir(app, ctx(CONDUCTOR), { bytes: JPEG, type: 'image/jpeg' });
    expect(res.status).toBe(409);
  });

  it('recién entregada: todavía se acepta', async () => {
    const app = await buildApp(
      makeDb([[{ driverUserId: CONDUCTOR, status: 'entregado', deliveredAt: new Date() }]]),
    );
    expect((await subir(app, ctx(CONDUCTOR), { bytes: JPEG, type: 'image/jpeg' })).status).toBe(
      200,
    );
  });

  it('sin bucket configurado → 503 storage_unavailable', async () => {
    const { createAssignmentsRoutes } = await import('../../src/routes/assignments.js');
    const app = new Hono();
    app.use('/assignments/*', async (c, next) => {
      c.set('userContext', JSON.parse(ctx(CONDUCTOR)));
      await next();
    });
    app.route(
      '/assignments',
      createAssignmentsRoutes({ db: makeDb([[abierta]]) as never, logger, geofenceRadiusM: 150 }),
    );
    const res = await subir(app, null, { bytes: JPEG, type: 'image/jpeg' });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'storage_unavailable' });
  });
});

describe('GET /assignments/:id/evidencia-entrega/foto', () => {
  const fila = (uri: string | null) => ({
    assignmentId: ASSIGNMENT_ID,
    driverUserId: CONDUCTOR,
    empresaId: EMPRESA,
    deliveryEvidenceUrl: uri,
  });
  const leer = (app: Hono, userCtx: string) =>
    app.request(`/assignments/${ASSIGNMENT_ID}/evidencia-entrega/foto`, {
      headers: { 'x-test-userctx': userCtx },
    });

  it('devuelve la imagen que subió el conductor, al conductor y a quien gestiona la empresa', async () => {
    const dbSubida = makeDb([[abierta]]);
    await subir(await buildApp(dbSubida), ctx(CONDUCTOR), { bytes: JPEG, type: 'image/jpeg' });
    const uri = String(dbSubida.sets[0]?.deliveryEvidenceUrl);

    for (const quien of [ctx(CONDUCTOR), ctx('user-dueno', 'dueno')]) {
      const res = await leer(await buildApp(makeDb([[fila(uri)]])), quien);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/jpeg');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    }
  });

  it('otra empresa → 403', async () => {
    const res = await leer(
      await buildApp(makeDb([[fila('file:/x/entregas/a/b.jpg')]])),
      ctx('otro', 'dueno', 'otra-empresa'),
    );
    expect(res.status).toBe(403);
  });

  it('sin foto, o con una ubicación fuera del bucket → 404', async () => {
    expect((await leer(await buildApp(makeDb([[fila(null)]])), ctx(CONDUCTOR))).status).toBe(404);
    expect(
      (await leer(await buildApp(makeDb([[fila('file:/etc/passwd.jpg')]])), ctx(CONDUCTOR))).status,
    ).toBe(404);
  });

  it('asignación inexistente → 404', async () => {
    expect((await leer(await buildApp(makeDb([[]])), ctx(CONDUCTOR))).status).toBe(404);
  });
});
