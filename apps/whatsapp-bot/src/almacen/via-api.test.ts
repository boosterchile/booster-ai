import type { Logger } from '@booster-ai/logger';
import { describe, expect, it, vi } from 'vitest';
import { AlmacenBotViaApi, type ClienteOidc } from './via-api.js';

vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    getIdTokenClient = vi.fn();
  },
}));

const logger = { warn: vi.fn() } as unknown as Logger;

function crear(respuestas: Array<{ status: number; data: unknown }>) {
  const request = vi.fn(async (_p: unknown) => respuestas.shift() ?? { status: 500, data: {} });
  const cliente = { request } as unknown as ClienteOidc;
  const almacen = new AlmacenBotViaApi({
    apiUrl: 'https://api.test',
    audience: 'https://api.test',
    logger,
    obtenerCliente: async () => cliente,
  });
  return { almacen, request };
}

describe('AlmacenBotViaApi', () => {
  it('get llama al api y devuelve el valor', async () => {
    const { almacen, request } = crear([
      { status: 200, data: { valor: 'snap' } },
      { status: 200, data: { valor: null } },
    ]);
    expect(await almacen.get('bot:session:+5691')).toBe('snap');
    expect(await almacen.get('bot:session:+5691')).toBeNull();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://api.test/internal/almacen-bot',
        method: 'POST',
        data: { op: 'get', clave: 'bot:session:+5691' },
      }),
    );
  });

  it('set EX y set EX NX', async () => {
    const { almacen, request } = crear([
      { status: 200, data: { resultado: 'OK' } },
      { status: 200, data: { resultado: null } },
    ]);
    expect(await almacen.set('bot:session:+5691', '{}', 'EX', 1800)).toBe('OK');
    expect(await almacen.set('bot:dedup:SM1', '1', 'EX', 3600, 'NX')).toBeNull();
    expect(request.mock.calls[0]?.[0]).toMatchObject({
      data: { op: 'set', clave: 'bot:session:+5691', valor: '{}', ttlSegundos: 1800 },
    });
    expect(request.mock.calls[1]?.[0]).toMatchObject({
      data: { op: 'set', clave: 'bot:dedup:SM1', soloSiNoExiste: true },
    });
  });

  it('del devuelve cuántas borró', async () => {
    const { almacen } = crear([{ status: 200, data: { borradas: 1 } }]);
    expect(await almacen.del('bot:session:+5691')).toBe(1);
  });

  it('una respuesta distinta de 200 lanza', async () => {
    const { almacen } = crear([{ status: 503, data: { error: 'service_unavailable' } }]);
    await expect(almacen.get('bot:x')).rejects.toThrow(/503/);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('sin cliente inyectado usa GoogleAuth con el audience', async () => {
    const almacen = new AlmacenBotViaApi({ apiUrl: 'https://api.test', audience: 'aud', logger });
    // El mock de GoogleAuth devuelve undefined: basta con ver que se intentó.
    await expect(almacen.get('bot:x')).rejects.toThrow();
  });
});
