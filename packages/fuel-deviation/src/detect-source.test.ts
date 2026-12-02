import { describe, expect, it } from 'vitest';
import {
  RECENT_READINGS,
  type SourceCensus,
  detectFuelSource,
  stoppedSendingAtMs,
} from './detect-source.js';

const NOW = Date.UTC(2026, 11, 2, 14, 0, 0);
const HOUR = 3_600_000;

function census(over: Partial<SourceCensus>): SourceCensus {
  return {
    recentReadings: RECENT_READINGS,
    recentWhileMoving: true,
    recentCounterReadings: 0,
    recentLevelReadings: 0,
    counterLastMs: null,
    counterAdvanceL: null,
    levelLastMs: null,
    levelDistinct: 0,
    ...over,
  };
}

/**
 * Prod al 2026-12-02 (`.specs/combustible-claro`): últimas 500 lecturas en
 * movimiento, y avance del contador y valores distintos del nivel en 30 días.
 */
const PROD: Record<string, SourceCensus> = {
  KFKW23: census({
    recentCounterReadings: 500,
    recentLevelReadings: 500,
    counterLastMs: NOW,
    counterAdvanceL: 4524,
    levelLastMs: NOW,
    levelDistinct: 99,
  }),
  PLFL57: census({
    recentCounterReadings: 436,
    recentLevelReadings: 436,
    counterLastMs: NOW,
    counterAdvanceL: 4481,
    levelLastMs: NOW,
    levelDistinct: 78,
  }),
  JLKT54: census({
    recentLevelReadings: 418,
    levelLastMs: NOW - 9 * 24 * HOUR,
    levelDistinct: 101,
  }),
  JWTH77: census({ recentLevelReadings: 500, levelLastMs: NOW, levelDistinct: 92 }),
  VFZH68: census({ recentLevelReadings: 500, levelLastMs: NOW, levelDistinct: 35 }),
  KZXB64: census({
    counterLastMs: NOW - 20 * HOUR,
    counterAdvanceL: 3791,
    levelLastMs: NOW - 20 * HOUR,
    levelDistinct: 97,
  }),
  RCPC20: census({ recentReadings: 94, counterAdvanceL: 0 }),
  FHJS10: census({ recentReadings: 370, recentWhileMoving: false }),
};

describe('detectFuelSource', () => {
  it('un camión con contador y nivel en sus últimas lecturas mide ambos', () => {
    const d = detectFuelSource(PROD.KFKW23 as SourceCensus);
    expect(d).toMatchObject({ source: 'counter_and_level', counter: true, level: true });
    expect(d.counterShare).toBe(1);
    expect(d.levelShare).toBe(1);
  });

  it('PLFL57 (87 % de sus últimas lecturas) sigue midiendo ambos', () => {
    expect(detectFuelSource(PROD.PLFL57 as SourceCensus).source).toBe('counter_and_level');
  });

  it('los camiones que solo mandan el nivel miden el nivel', () => {
    expect(detectFuelSource(PROD.JLKT54 as SourceCensus).source).toBe('level');
    expect(detectFuelSource(PROD.JWTH77 as SourceCensus).source).toBe('level');
  });

  it('VFZH68 mide el nivel desde el día en que empezó a mandarlo', () => {
    expect(detectFuelSource(PROD.VFZH68 as SourceCensus).source).toBe('level');
  });

  it('KZXB64, que dejó de mandar el CAN, no envía combustible aunque el mes lo traiga', () => {
    expect(detectFuelSource(PROD.KZXB64 as SourceCensus).source).toBe('none');
  });

  it('un contador que no avanza no cuenta, y un camión sin nada no envía', () => {
    expect(detectFuelSource(PROD.RCPC20 as SourceCensus).source).toBe('none');
    expect(detectFuelSource(PROD.FHJS10 as SourceCensus).source).toBe('none');
  });

  it('cuenta con 1 de cada 5 de las últimas lecturas (100 de 500)', () => {
    const nivel = { levelLastMs: NOW, levelDistinct: 35 };
    expect(detectFuelSource(census({ ...nivel, recentLevelReadings: 99 })).level).toBe(false);
    expect(detectFuelSource(census({ ...nivel, recentLevelReadings: 100 })).level).toBe(true);
  });

  it('el contador tiene que haber avanzado al menos 10 L en el mes', () => {
    const base = { recentCounterReadings: 500, counterLastMs: NOW };
    expect(detectFuelSource(census({ ...base, counterAdvanceL: 9.9 })).counter).toBe(false);
    expect(detectFuelSource(census({ ...base, counterAdvanceL: 10 })).counter).toBe(true);
  });

  it('un nivel con menos de 10 valores en el mes es un sensor pegado', () => {
    const nivel = { recentLevelReadings: 500, levelLastMs: NOW };
    expect(detectFuelSource(census({ ...nivel, levelDistinct: 9 })).level).toBe(false);
    expect(detectFuelSource(census({ ...nivel, levelDistinct: 10 })).level).toBe(true);
  });

  it('no mira cuánto hace de la última lectura: la ventana ya es lo más reciente', () => {
    // Un camión estacionado 10 días conserva lo que mandó en su último manejo.
    const parado = census({
      recentLevelReadings: 500,
      levelLastMs: NOW - 10 * 24 * HOUR,
      levelDistinct: 40,
    });
    expect(detectFuelSource(parado).source).toBe('level');
  });

  it('un camión sin lecturas no detecta nada y no divide por cero', () => {
    const d = detectFuelSource(census({ recentReadings: 0 }));
    expect(d).toEqual({
      source: 'none',
      counter: false,
      level: false,
      counterShare: 0,
      levelShare: 0,
    });
  });
});

describe('stoppedSendingAtMs', () => {
  it('KZXB64: mandaba combustible en el mes y ya no; dejó de mandarlo con su última lectura', () => {
    const c = PROD.KZXB64 as SourceCensus;
    expect(stoppedSendingAtMs(c, detectFuelSource(c))).toBe(NOW - 20 * HOUR);
  });

  it('toma la lectura más reciente de lo que dejó de mandar', () => {
    const c = census({
      counterLastMs: NOW - 30 * HOUR,
      counterAdvanceL: 200,
      levelLastMs: NOW - 2 * HOUR,
      levelDistinct: 50,
    });
    expect(stoppedSendingAtMs(c, detectFuelSource(c))).toBe(NOW - 2 * HOUR);
  });

  it('no avisa si el camión todavía manda algo, ni si nunca mandó', () => {
    for (const nombre of ['KFKW23', 'JWTH77', 'VFZH68', 'RCPC20', 'FHJS10']) {
      const c = PROD[nombre] as SourceCensus;
      expect(stoppedSendingAtMs(c, detectFuelSource(c))).toBeNull();
    }
  });

  it('un nivel pegado del mes no cuenta como algo que dejó de mandar', () => {
    const c = census({ levelLastMs: NOW - HOUR, levelDistinct: 3 });
    expect(stoppedSendingAtMs(c, detectFuelSource(c))).toBeNull();
  });
});
