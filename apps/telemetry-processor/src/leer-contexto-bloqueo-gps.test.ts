import { describe, expect, it } from 'vitest';
import { type FilaPuntoBloqueo, filaAPunto } from './leer-contexto-bloqueo-gps.js';

const EVENTO_MS = 1_700_000_000_000;

const fila = (extra: Partial<FilaPuntoBloqueo> = {}): FilaPuntoBloqueo => ({
  ts_ms: String(EVENTO_MS + 58_000),
  event_io_id: 0,
  io318: null,
  ignicion: null,
  satelites: null,
  latitud: null,
  longitud: null,
  ...extra,
});

describe('filaAPunto', () => {
  it('fila de término tal como la entrega pg (bigint y numeric como texto)', () => {
    expect(
      filaAPunto(
        fila({
          event_io_id: 318,
          io318: '0',
          ignicion: '1',
          satelites: 12,
          latitud: '-30.407600',
          longitud: '-71.445100',
        }),
        EVENTO_MS,
      ),
    ).toEqual({
      offsetMs: 58_000,
      eventIoId: 318,
      io318: 0,
      ignicion: true,
      satelites: 12,
      latitud: -30.4076,
      longitud: -71.4451,
    });
  });

  it('punto periódico sin IO 318 ni ignición: quedan en null', () => {
    expect(filaAPunto(fila(), EVENTO_MS)).toEqual({
      offsetMs: 58_000,
      eventIoId: 0,
      io318: null,
      ignicion: null,
      satelites: 0,
      latitud: 0,
      longitud: 0,
    });
  });

  it('ignición 0 es apagado, no desconocido', () => {
    expect(filaAPunto(fila({ ignicion: '0' }), EVENTO_MS)?.ignicion).toBe(false);
  });

  it('un valor que no es número queda en null', () => {
    const punto = filaAPunto(fila({ io318: 'abc', ignicion: '' }), EVENTO_MS);
    expect(punto?.io318).toBeNull();
    expect(punto?.ignicion).toBeNull();
  });

  it('hora ilegible: la fila se descarta', () => {
    expect(filaAPunto(fila({ ts_ms: 'x' }), EVENTO_MS)).toBeNull();
  });
});
