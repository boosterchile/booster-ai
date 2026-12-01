import { describe, expect, it } from 'vitest';
import { type SourceCensus, detectFuelSource } from './detect-source.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1, 18, 0, 0);

function census(over: Partial<SourceCensus>): SourceCensus {
  return {
    points: 100_000,
    counterPoints: 0,
    counterLastMs: null,
    counterAdvanceL: null,
    levelPoints: 0,
    levelLastMs: null,
    levelDistinct: 0,
    ...over,
  };
}

/** Censo de 30 días de prod al 2026-12-01 (`.specs/fuente-combustible-por-datos`). */
const PROD: Record<string, SourceCensus> = {
  KFKW23: census({
    points: 127_389,
    counterPoints: 127_389,
    counterLastMs: NOW,
    counterAdvanceL: 4559,
    levelPoints: 127_389,
    levelLastMs: NOW,
    levelDistinct: 99,
  }),
  PLFL57: census({
    points: 140_402,
    counterPoints: 67_700,
    counterLastMs: NOW,
    counterAdvanceL: 4369,
    levelPoints: 67_800,
    levelLastMs: NOW,
    levelDistinct: 78,
  }),
  JLKT54: census({
    points: 73_834,
    levelPoints: 38_800,
    levelLastMs: NOW - 4 * DAY,
    levelDistinct: 101,
  }),
  JWTH77: census({
    points: 174_580,
    levelPoints: 174_580,
    levelLastMs: NOW,
    levelDistinct: 92,
  }),
  VFZH68: census({ points: 81_355, levelPoints: 258, levelLastMs: NOW, levelDistinct: 3 }),
  FHJS10: census({ points: 523 }),
  RCPC20: census({
    points: 893,
    counterPoints: 80,
    counterLastMs: NOW,
    counterAdvanceL: 0,
  }),
};

describe('detectFuelSource', () => {
  it('detecta contador y nivel en un camión que manda los dos en todos sus puntos', () => {
    const d = detectFuelSource(PROD.KFKW23 as SourceCensus, NOW);
    expect(d.source).toBe('counter_and_level');
    expect(d.counter).toBe(true);
    expect(d.level).toBe(true);
    expect(d.counterShare).toBe(1);
  });

  it('detecta los dos con la mitad de los puntos (PLFL57, 48 %)', () => {
    expect(detectFuelSource(PROD.PLFL57 as SourceCensus, NOW).source).toBe('counter_and_level');
  });

  it('detecta solo nivel en los camiones sin contador', () => {
    expect(detectFuelSource(PROD.JLKT54 as SourceCensus, NOW).source).toBe('level');
    expect(detectFuelSource(PROD.JWTH77 as SourceCensus, NOW).source).toBe('level');
  });

  it('no detecta nivel con el 89 en muy pocos puntos (VFZH68, 0,3 %)', () => {
    const d = detectFuelSource(PROD.VFZH68 as SourceCensus, NOW);
    expect(d.source).toBe('none');
    expect(d.levelShare).toBeCloseTo(258 / 81_355, 6);
  });

  it('no detecta nada si el equipo no manda combustible (FHJS10)', () => {
    expect(detectFuelSource(PROD.FHJS10 as SourceCensus, NOW).source).toBe('none');
  });

  it('no detecta un contador que no avanza (RCPC20, contador en 0)', () => {
    expect(detectFuelSource(PROD.RCPC20 as SourceCensus, NOW).counter).toBe(false);
  });

  it('exige que el contador avance al menos 10 L', () => {
    const base = {
      counterPoints: 100_000,
      counterLastMs: NOW,
    };
    expect(detectFuelSource(census({ ...base, counterAdvanceL: 9.9 }), NOW).counter).toBe(false);
    expect(detectFuelSource(census({ ...base, counterAdvanceL: 10 }), NOW).counter).toBe(true);
  });

  it('exige el 20 % de los puntos', () => {
    const nivel = { levelLastMs: NOW, levelDistinct: 50 };
    expect(detectFuelSource(census({ ...nivel, levelPoints: 19_999 }), NOW).level).toBe(false);
    expect(detectFuelSource(census({ ...nivel, levelPoints: 20_000 }), NOW).level).toBe(true);
  });

  it('deja de detectar una fuente sin lecturas en los últimos 7 días', () => {
    const contador = { counterPoints: 100_000, counterAdvanceL: 500 };
    expect(
      detectFuelSource(census({ ...contador, counterLastMs: NOW - 7 * DAY }), NOW).counter,
    ).toBe(true);
    expect(
      detectFuelSource(census({ ...contador, counterLastMs: NOW - 7 * DAY - 1 }), NOW).counter,
    ).toBe(false);
  });

  it('exige que el nivel tome al menos 10 valores distintos (un sensor pegado no es nivel)', () => {
    const nivel = { levelPoints: 100_000, levelLastMs: NOW };
    expect(detectFuelSource(census({ ...nivel, levelDistinct: 9 }), NOW).level).toBe(false);
    expect(detectFuelSource(census({ ...nivel, levelDistinct: 10 }), NOW).level).toBe(true);
  });

  it('detecta solo contador cuando el nivel no pasa', () => {
    const d = detectFuelSource(
      census({ counterPoints: 100_000, counterLastMs: NOW, counterAdvanceL: 300 }),
      NOW,
    );
    expect(d.source).toBe('counter');
  });

  it('un camión sin puntos no detecta nada y no divide por cero', () => {
    const d = detectFuelSource(census({ points: 0 }), NOW);
    expect(d.source).toBe('none');
    expect(d.counterShare).toBe(0);
    expect(d.levelShare).toBe(0);
  });
});
