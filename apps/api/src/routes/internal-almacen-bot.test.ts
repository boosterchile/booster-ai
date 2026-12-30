import type { Logger } from '@booster-ai/logger';
import { describe, expect, it, vi } from 'vitest';
import type { ClienteKv } from '../services/almacen-efimero/tipos.js';
import { createInternalAlmacenBotRoutes } from './internal-almacen-bot.js';

const logger = { warn: vi.fn() } as unknown as Logger;

function almacenFalso(over: Partial<Record<keyof ClienteKv, unknown>> = {}) {
  return {
    get: vi.fn().mockResolvedValue('snap'),
    set: vi.fn().mockResolvedValue('OK'),
    getdel: vi.fn(),
    del: vi.fn().mockResolvedValue(1),
    multi: vi.fn(),
    ...over,
  } as unknown as ClienteKv & Record<string, ReturnType<typeof vi.fn>>;
}

function post(app: ReturnType<typeof createInternalAlmacenBotRoutes>, body: unknown) {
  return app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /internal/almacen-bot', () => {
  it('get devuelve el valor guardado', async () => {
    const almacen = almacenFalso();
    const app = createInternalAlmacenBotRoutes({ almacen, logger });
    const res = await post(app, { op: 'get', clave: 'bot:session:+56911112222' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ valor: 'snap' });
    expect(almacen.get).toHaveBeenCalledWith('bot:session:+56911112222');
  });

  it('set con TTL, y con soloSiNoExiste pasa NX', async () => {
    const almacen = almacenFalso({
      set: vi.fn().mockResolvedValueOnce('OK').mockResolvedValueOnce(null),
    });
    const app = createInternalAlmacenBotRoutes({ almacen, logger });

    const r1 = await post(app, {
      op: 'set',
      clave: 'bot:session:+5691',
      valor: '{}',
      ttlSegundos: 1800,
    });
    expect(await r1.json()).toEqual({ resultado: 'OK' });
    expect(almacen.set).toHaveBeenLastCalledWith('bot:session:+5691', '{}', 'EX', 1800);

    const r2 = await post(app, {
      op: 'set',
      clave: 'bot:dedup:SM123',
      valor: '1',
      ttlSegundos: 86400,
      soloSiNoExiste: true,
    });
    expect(await r2.json()).toEqual({ resultado: null });
    expect(almacen.set).toHaveBeenLastCalledWith('bot:dedup:SM123', '1', 'EX', 86400, 'NX');
  });

  it('del devuelve cuántas borró', async () => {
    const almacen = almacenFalso();
    const app = createInternalAlmacenBotRoutes({ almacen, logger });
    const res = await post(app, { op: 'del', clave: 'bot:session:+5691' });
    expect(await res.json()).toEqual({ borradas: 1 });
  });

  it('rechaza claves fuera de bot: (contadores y tickets del api)', async () => {
    const almacen = almacenFalso();
    const app = createInternalAlmacenBotRoutes({ almacen, logger });
    for (const clave of ['rl:signup-request:1.2.3.4', 'sse-ticket:abc', 'bot:', 'bot:a b']) {
      const res = await post(app, { op: 'get', clave });
      expect(res.status).toBe(400);
    }
    expect(almacen.get).not.toHaveBeenCalled();
  });

  it('rechaza TTL fuera de rango y op desconocida', async () => {
    const almacen = almacenFalso();
    const app = createInternalAlmacenBotRoutes({ almacen, logger });
    expect(
      (await post(app, { op: 'set', clave: 'bot:x', valor: 'v', ttlSegundos: 0 })).status,
    ).toBe(400);
    expect((await post(app, { op: 'getdel', clave: 'bot:x' })).status).toBe(400);
    expect(almacen.set).not.toHaveBeenCalled();
  });

  it('si el almacén falla responde 503', async () => {
    const almacen = almacenFalso({ get: vi.fn().mockRejectedValue(new Error('timeout')) });
    const app = createInternalAlmacenBotRoutes({ almacen, logger });
    const res = await post(app, { op: 'get', clave: 'bot:session:+5691' });
    expect(res.status).toBe(503);
    expect(logger.warn).toHaveBeenCalled();
  });
});
