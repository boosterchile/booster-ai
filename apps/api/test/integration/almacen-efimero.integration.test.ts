import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { createRateLimitPinMiddleware } from '../../src/middleware/rate-limit-pin.js';
import { createRateLimitSignupMiddleware } from '../../src/middleware/rate-limit-signup.js';
import { AlmacenEfimeroPostgres } from '../../src/services/almacen-efimero/postgres.js';
import { consumeStreamTicket, mintStreamTicket } from '../../src/services/sse-ticket.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Almacén efímero sobre Postgres real (.specs/retiro-memorystore): la
 * semántica que antes daba Redis y de la que dependen los límites de
 * intentos, los tickets del SSE y los dedupe. Dos instancias de
 * `AlmacenEfimeroPostgres` sobre pools distintos simulan dos instancias de
 * Cloud Run que comparten contadores.
 */

const logger = {
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
  child: () => logger,
} as unknown as Logger;

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('integration: almacén efímero en Postgres', () => {
  let a: TestDbHandle;
  let b: TestDbHandle;
  let instanciaA: AlmacenEfimeroPostgres;
  let instanciaB: AlmacenEfimeroPostgres;

  beforeAll(() => {
    a = createTestDb();
    b = createTestDb();
    instanciaA = new AlmacenEfimeroPostgres(a.pool);
    instanciaB = new AlmacenEfimeroPostgres(b.pool);
  });

  afterAll(async () => {
    await a.pool.end();
    await b.pool.end();
  });

  beforeEach(async () => {
    await a.pool.query('DELETE FROM almacen_efimero');
  });

  test('la tabla es UNLOGGED', async () => {
    const { rows } = await a.pool.query(
      "SELECT relpersistence FROM pg_class WHERE relname = 'almacen_efimero'",
    );
    expect(rows[0]?.relpersistence).toBe('u');
  });

  test('contador compartido entre instancias; la ventana no se renueva', async () => {
    const r1 = await instanciaA.multi().incr('rl:x').expire('rl:x', 60, 'NX').exec();
    const r2 = await instanciaB.multi().incr('rl:x').expire('rl:x', 60, 'NX').exec();
    expect(r1).toEqual([
      [null, 1],
      [null, 1],
    ]);
    expect(r2).toEqual([
      [null, 2],
      [null, 0],
    ]);
  });

  test('incrementos simultáneos no se pierden', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? instanciaA : instanciaB).multi().incr('rl:c').expire('rl:c', 60, 'NX').exec(),
      ),
    );
    const { rows } = await a.pool.query("SELECT valor FROM almacen_efimero WHERE clave = 'rl:c'");
    expect(rows[0]?.valor).toBe('20');
  });

  test('vencida la ventana, el contador parte de nuevo en 1', async () => {
    await instanciaA.multi().incr('rl:v').expire('rl:v', 1, 'NX').exec();
    await instanciaA.multi().incr('rl:v').expire('rl:v', 1, 'NX').exec();
    await esperar(1200);
    const r = await instanciaA.multi().incr('rl:v').expire('rl:v', 1, 'NX').exec();
    expect(r?.[0]).toEqual([null, 1]);
    expect(r?.[1]).toEqual([null, 1]);
  });

  test('SET NX EX: una sola toma gana entre llamadas simultáneas', async () => {
    const resultados = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? instanciaA : instanciaB).set('safety:dedupe:1:crash', '1', 'EX', 600, 'NX'),
      ),
    );
    expect(resultados.filter((r) => r === 'OK')).toHaveLength(1);
  });

  test('SET NX EX: vencida, se puede tomar de nuevo', async () => {
    expect(await instanciaA.set('bot:dedup:SM1', '1', 'EX', 1, 'NX')).toBe('OK');
    expect(await instanciaB.set('bot:dedup:SM1', '1', 'EX', 1, 'NX')).toBeNull();
    await esperar(1200);
    expect(await instanciaB.set('bot:dedup:SM1', '1', 'EX', 1, 'NX')).toBe('OK');
  });

  test('get no ve lo vencido; set pisa; del borra', async () => {
    await instanciaA.set('k', 'v1', 'EX', 60);
    await instanciaA.set('k', 'v2', 'EX', 60);
    expect(await instanciaB.get('k')).toBe('v2');
    expect(await instanciaB.del('k')).toBe(1);
    expect(await instanciaA.get('k')).toBeNull();
    await instanciaA.set('corta', 'v', 'EX', 1);
    await esperar(1200);
    expect(await instanciaA.get('corta')).toBeNull();
    expect(await instanciaA.limpiarVencidas()).toBe(1);
  });

  test('ticket del SSE: un solo uso aunque lleguen dos consumos a la vez', async () => {
    const { ticket } = await mintStreamTicket({
      redis: instanciaA,
      uid: 'u1',
      assignmentId: 'as1',
    });
    const consumos = await Promise.all([
      consumeStreamTicket({ redis: instanciaA, ticket, assignmentId: 'as1' }),
      consumeStreamTicket({ redis: instanciaB, ticket, assignmentId: 'as1' }),
    ]);
    expect(consumos.filter((c) => c?.uid === 'u1')).toHaveLength(1);
    expect(consumos.filter((c) => c === null)).toHaveLength(1);
  });

  test('límite de signup: el 6.º intento desde la misma IP es 429, sumando instancias', async () => {
    const appA = new Hono();
    appA.use('*', createRateLimitSignupMiddleware({ redis: instanciaA, logger }));
    appA.post('/', (c) => c.json({ ok: true }));
    const appB = new Hono();
    appB.use('*', createRateLimitSignupMiddleware({ redis: instanciaB, logger }));
    appB.post('/', (c) => c.json({ ok: true }));

    const estados: number[] = [];
    for (let i = 0; i < 6; i++) {
      const app = i % 2 ? appA : appB;
      const res = await app.request('/', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' },
      });
      estados.push(res.status);
    }
    expect(estados).toEqual([200, 200, 200, 200, 200, 429]);
  });

  test('límite de PIN: el éxito limpia el contador por RUT', async () => {
    const app = new Hono();
    app.use('*', createRateLimitPinMiddleware({ redis: instanciaA, logger, limitPerRut: 2 }));
    app.post('/', (c) => c.json({ ok: true }));
    const pedir = () =>
      app.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8, 10.0.0.1' },
        body: JSON.stringify({ rut: '11.111.111-1' }),
      });
    for (let i = 0; i < 5; i++) {
      expect((await pedir()).status).toBe(200);
    }
    // El contador por IP sí acumula (no se perdona en el éxito); el por RUT
    // se borró en cada 2xx, por eso nunca llegó al límite de 2.
    const { rows } = await a.pool.query(
      "SELECT clave, valor FROM almacen_efimero WHERE clave LIKE 'rl:pin-activate:%' ORDER BY clave",
    );
    expect(rows).toEqual([{ clave: 'rl:pin-activate:ip:203.0.113.8', valor: '5' }]);
  });

  test('si la base no responde, el límite falla cerrado (503)', async () => {
    const caida = new AlmacenEfimeroPostgres({
      query: () => Promise.reject(new Error('connection terminated')),
    });
    const app = new Hono();
    app.use('*', createRateLimitSignupMiddleware({ redis: caida, logger }));
    app.post('/', (c) => c.json({ ok: true }));
    const res = await app.request('/', { method: 'POST' });
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('30');
  });
});
