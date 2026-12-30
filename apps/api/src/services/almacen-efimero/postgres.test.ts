import type { Logger } from '@booster-ai/logger';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlmacenEfimeroPostgres, type PoolConsultas, normalizarClave } from './postgres.js';

/**
 * Unit del adaptador Postgres: qué sentencia corre cada comando, con qué
 * parámetros, y cómo se traduce la respuesta a la forma de ioredis. La
 * semántica contra una base real (ventanas, NX simultáneos, GETDEL de un
 * solo uso) está en test/integration/almacen-efimero.integration.test.ts.
 */

interface Respuesta {
  rows?: Array<Record<string, unknown>>;
  rowCount?: number | null;
}

function poolFalso(respuestas: Respuesta[] = []) {
  const llamadas: Array<{ texto: string; valores: unknown[] | undefined }> = [];
  const pool: PoolConsultas = {
    query: vi.fn(async (texto: string, valores?: unknown[]) => {
      llamadas.push({ texto, valores });
      const r = respuestas.shift() ?? {};
      return { rows: r.rows ?? [], rowCount: r.rowCount ?? 0 };
    }),
  };
  return { pool, llamadas };
}

const logger = {
  debug: vi.fn(),
  warn: vi.fn(),
} as unknown as Logger;

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('AlmacenEfimeroPostgres', () => {
  it('get devuelve el valor vigente o null', async () => {
    const { pool, llamadas } = poolFalso([{ rows: [{ valor: 'x' }] }, { rows: [] }]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.get('k')).toBe('x');
    expect(await almacen.get('k')).toBeNull();
    expect(llamadas[0]?.texto).toMatch(/expira_en > now\(\)/);
    expect(llamadas[0]?.valores).toEqual(['k']);
  });

  it('set EX hace upsert con el TTL y responde OK', async () => {
    const { pool, llamadas } = poolFalso([{ rowCount: 1 }]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.set('k', 'v', 'EX', 60)).toBe('OK');
    expect(llamadas[0]?.texto).toMatch(/ON CONFLICT \(clave\) DO UPDATE/);
    expect(llamadas[0]?.texto).not.toMatch(/RETURNING/);
    expect(llamadas[0]?.valores).toEqual(['k', 60, 'v']);
  });

  it('set EX NX: OK si tomó la clave, null si ya estaba tomada', async () => {
    const { pool, llamadas } = poolFalso([{ rowCount: 1 }, { rowCount: 0 }]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.set('k', '1', 'EX', 600, 'NX')).toBe('OK');
    expect(await almacen.set('k', '1', 'EX', 600, 'NX')).toBeNull();
    // La rama UPDATE solo pisa una fila vencida.
    expect(llamadas[0]?.texto).toMatch(
      /WHERE a\.expira_en IS NOT NULL AND a\.expira_en <= now\(\)/,
    );
  });

  it('rechaza un TTL inválido sin tocar la base', async () => {
    const { pool } = poolFalso();
    const almacen = new AlmacenEfimeroPostgres(pool);
    await expect(almacen.set('k', 'v', 'EX', 0)).rejects.toThrow(/TTL inválido/);
    await expect(almacen.multi().incr('k').expire('k', -1, 'NX').exec()).rejects.toThrow(
      /TTL inválido/,
    );
    await expect(almacen.multi().expire('k', Number.NaN, 'NX').exec()).rejects.toThrow(
      /TTL inválido/,
    );
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('getdel devuelve el valor solo si estaba vigente', async () => {
    const { pool, llamadas } = poolFalso([
      { rows: [{ valor: 'p', vigente: true }] },
      { rows: [{ valor: 'p', vigente: false }] },
      { rows: [] },
    ]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.getdel('t')).toBe('p');
    expect(await almacen.getdel('t')).toBeNull();
    expect(await almacen.getdel('t')).toBeNull();
    expect(llamadas[0]?.texto).toMatch(/^\s*DELETE FROM almacen_efimero/);
  });

  it('del cuenta solo las claves vigentes', async () => {
    const { pool } = poolFalso([{ rows: [{ vigente: true }] }, { rows: [{ vigente: false }] }]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.del('k')).toBe(1);
    expect(await almacen.del('k')).toBe(0);
  });

  it('multi: incr + expire NX de la misma clave van en UNA sentencia', async () => {
    const { pool, llamadas } = poolFalso([
      { rows: [{ valor: '3', ttl_puesto: false }] },
      { rows: [{ valor: '1', ttl_puesto: true }] },
    ]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    const r = await almacen
      .multi()
      .incr('rut')
      .expire('rut', 900, 'NX')
      .incr('ip')
      .expire('ip', 900, 'NX')
      .exec();
    expect(r).toEqual([
      [null, 3],
      [null, 0],
      [null, 1],
      [null, 1],
    ]);
    expect(llamadas).toHaveLength(2);
    expect(llamadas[0]?.valores).toEqual(['rut', 900]);
    expect(llamadas[1]?.valores).toEqual(['ip', 900]);
    expect(llamadas[0]?.texto).toMatch(/COALESCE\(a\.expira_en, EXCLUDED\.expira_en\)/);
  });

  it('multi: incr y expire sueltos (o de claves distintas) van por separado', async () => {
    const { pool, llamadas } = poolFalso([
      { rows: [{ valor: '7' }] },
      { rowCount: 1 },
      { rowCount: 0 },
    ]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    const r = await almacen.multi().incr('a').expire('b', 10, 'NX').expire('c', 10, 'NX').exec();
    expect(r).toEqual([
      [null, 7],
      [null, 1],
      [null, 0],
    ]);
    expect(llamadas).toHaveLength(3);
    expect(llamadas[0]?.texto).toMatch(/VALUES \(\$1, '1', NULL\)/);
    expect(llamadas[1]?.texto).toMatch(/^\s*UPDATE almacen_efimero/);
  });

  it('si la base falla, exec lanza (los límites fallan cerrados)', async () => {
    const pool: PoolConsultas = {
      query: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    };
    const almacen = new AlmacenEfimeroPostgres(pool);
    await expect(almacen.multi().incr('k').expire('k', 60, 'NX').exec()).rejects.toThrow(
      'ECONNREFUSED',
    );
  });

  it('las claves largas se reemplazan por su SHA-256', async () => {
    const corta = 'rl:signup-request:1.2.3.4';
    expect(normalizarClave(corta)).toBe(corta);
    const larga = `rl:signup-request:${'x'.repeat(5000)}`;
    const n = normalizarClave(larga);
    expect(n).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(normalizarClave(`${larga}y`)).not.toBe(n);

    const { pool, llamadas } = poolFalso([{ rows: [] }]);
    await new AlmacenEfimeroPostgres(pool).get(larga);
    expect(llamadas[0]?.valores).toEqual([n]);
  });

  it('limpiarVencidas borra por tandas y devuelve cuántas', async () => {
    const { pool, llamadas } = poolFalso([{ rowCount: 12 }, { rowCount: null }]);
    const almacen = new AlmacenEfimeroPostgres(pool);
    expect(await almacen.limpiarVencidas(100)).toBe(12);
    expect(await almacen.limpiarVencidas()).toBe(0);
    expect(llamadas[0]?.valores).toEqual([100]);
    expect(llamadas[1]?.valores).toEqual([5000]);
  });

  it('iniciarLimpieza corre cada intervalo, registra fallas y se detiene', async () => {
    vi.useFakeTimers();
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [], rowCount: 3 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockRejectedValueOnce(new Error('timeout'));
    const almacen = new AlmacenEfimeroPostgres({ query });
    const detener = almacen.iniciarLimpieza({ logger, intervaloMs: 1000 });

    await vi.advanceTimersByTimeAsync(3000);
    expect(query).toHaveBeenCalledTimes(3);
    expect(logger.debug).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { err: 'timeout' },
      'almacen-efimero: la limpieza de vencidas falló (no bloqueante)',
    );

    detener();
    await vi.advanceTimersByTimeAsync(5000);
    expect(query).toHaveBeenCalledTimes(3);
  });
});
