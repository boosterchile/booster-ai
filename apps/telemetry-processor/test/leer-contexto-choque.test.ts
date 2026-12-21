import { describe, expect, it, vi } from 'vitest';
import { leerPatente, leerPuntosAlrededor } from '../src/leer-contexto-choque.js';

function db(rows: unknown[]) {
  return { execute: vi.fn().mockResolvedValue({ rows }) } as never as {
    execute: ReturnType<typeof vi.fn>;
  };
}

describe('leerPuntosAlrededor', () => {
  it('convierte las filas a offsets respecto del impacto', async () => {
    const d = db([
      { ts_ms: '1699999997000', velocidad_kmh: 92 },
      { ts_ms: '1700000004000', velocidad_kmh: 15 },
    ]);
    const puntos = await leerPuntosAlrededor({
      db: d as never,
      imei: '356307042441013',
      impactoMs: 1_700_000_000_000,
    });
    expect(puntos).toEqual([
      { offsetMs: -3000, speedKmh: 92 },
      { offsetMs: 4000, speedKmh: 15 },
    ]);
    expect(d.execute).toHaveBeenCalledTimes(1);
  });

  it('descarta filas con valores no numéricos', async () => {
    const d = db([
      { ts_ms: 'x', velocidad_kmh: 10 },
      { ts_ms: '1700000001000', velocidad_kmh: null },
      { ts_ms: '1700000002000', velocidad_kmh: 7 },
    ]);
    const puntos = await leerPuntosAlrededor({
      db: d as never,
      imei: '356307042441013',
      impactoMs: 1_700_000_000_000,
    });
    expect(puntos).toEqual([{ offsetMs: 2000, speedKmh: 7 }]);
  });
});

describe('leerPatente', () => {
  it('devuelve la patente del vehículo', async () => {
    const d = db([{ patente: 'ABCD12' }]);
    expect(
      await leerPatente({
        db: d as never,
        vehicleId: '11111111-2222-4333-8444-555555555555',
        imei: '356307042441013',
      }),
    ).toBe('ABCD12');
  });

  it('sin vehicleId busca por IMEI; sin fila devuelve null', async () => {
    const d = db([]);
    expect(await leerPatente({ db: d as never, vehicleId: null, imei: '356307042441013' })).toBe(
      null,
    );
    expect(d.execute).toHaveBeenCalledTimes(1);
  });
});
