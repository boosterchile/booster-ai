import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type PuntoVelocidad,
  avisaAlCliente,
  clasificarChoque,
  velocidadAntesDelImpacto,
  velocidadMinimaPosterior,
} from './clasificar-choque.js';

const p = (offsetMs: number, speedKmh: number): PuntoVelocidad => ({ offsetMs, speedKmh });

describe('clasificarChoque', () => {
  it('a 90 km/h y sigue a 90: por revisar, pero solo al agotar la espera', () => {
    const base = {
      velocidadAntesKmh: 90,
      posteriores: [p(1000, 91), p(5000, 90), p(9000, 90), p(13000, 92)],
    };
    expect(clasificarChoque({ ...base, esperaAgotada: false })).toBeNull();
    expect(clasificarChoque({ ...base, esperaAgotada: true })).toBe('por_revisar');
    expect(avisaAlCliente('por_revisar')).toBe(false);
  });

  it('a 60 km/h y baja a 0 dentro de 10 s: choque probable de inmediato, con aviso', () => {
    const c = clasificarChoque({
      velocidadAntesKmh: 60,
      posteriores: [p(1000, 35), p(3000, 8), p(5000, 0)],
      esperaAgotada: false,
    });
    expect(c).toBe('choque_probable');
    expect(avisaAlCliente('choque_probable')).toBe(true);
  });

  it('el umbral de detenido es 5 km/h inclusive', () => {
    const base = { velocidadAntesKmh: 60, esperaAgotada: true };
    expect(clasificarChoque({ ...base, posteriores: [p(4000, 5), p(12000, 5)] })).toBe(
      'choque_probable',
    );
    expect(clasificarChoque({ ...base, posteriores: [p(4000, 6), p(12000, 6)] })).toBe(
      'por_revisar',
    );
  });

  it('a 60 km/h sin ningún punto posterior: espera, y agotada la espera avisa', () => {
    const base = { velocidadAntesKmh: 60, posteriores: [] };
    expect(clasificarChoque({ ...base, esperaAgotada: false })).toBeNull();
    const c = clasificarChoque({ ...base, esperaAgotada: true });
    expect(c).toBe('sin_datos_posteriores');
    expect(avisaAlCliente('sin_datos_posteriores')).toBe(true);
  });

  it('los datos se cortan dentro de los 10 s con el camión andando: sin datos posteriores', () => {
    const base = { velocidadAntesKmh: 60, posteriores: [p(1000, 48), p(2000, 40)] };
    expect(clasificarChoque({ ...base, esperaAgotada: false })).toBeNull();
    expect(clasificarChoque({ ...base, esperaAgotada: true })).toBe('sin_datos_posteriores');
  });

  it('sin puntos en la ventana, al agotar la espera decide el primero que llegó después', () => {
    const base = { velocidadAntesKmh: 60, esperaAgotada: true };
    expect(clasificarChoque({ ...base, posteriores: [p(14000, 0)] })).toBe('choque_probable');
    expect(clasificarChoque({ ...base, posteriores: [p(14000, 55)] })).toBe('por_revisar');
  });

  it('un punto pasada la ventana no decide mientras puedan faltar los de la ventana', () => {
    // Los registros de la traza (uno por segundo) llegan hasta 105 s después
    // que los periódicos: con solo el periódico de +12 s no se decide.
    const base = { velocidadAntesKmh: 60, esperaAgotada: false };
    expect(clasificarChoque({ ...base, posteriores: [p(12000, 8)] })).toBeNull();
    expect(clasificarChoque({ ...base, posteriores: [p(4000, 0), p(12000, 8)] })).toBe(
      'choque_probable',
    );
  });

  it('velocidad baja en el registro del impacto: no decide hasta agotar la espera', () => {
    // El GPS puede marcar ya la frenada; los puntos previos llegan después.
    const base = { velocidadAntesKmh: 3, posteriores: [p(2000, 0)] };
    expect(clasificarChoque({ ...base, esperaAgotada: false })).toBeNull();
    expect(clasificarChoque({ ...base, esperaAgotada: true })).toBe('por_revisar');
  });

  it('bajo 10 km/h cuenta como detenido', () => {
    expect(
      clasificarChoque({ velocidadAntesKmh: 9, posteriores: [p(2000, 0)], esperaAgotada: true }),
    ).toBe('por_revisar');
    expect(
      clasificarChoque({ velocidadAntesKmh: 10, posteriores: [p(2000, 0)], esperaAgotada: true }),
    ).toBe('choque_probable');
  });
});

describe('velocidades alrededor del impacto', () => {
  it('antes: el máximo entre el registro del impacto y los 10 s previos', () => {
    expect(velocidadAntesDelImpacto(0, [p(-12000, 80), p(-4000, 45), p(3000, 0)])).toBe(45);
    expect(velocidadAntesDelImpacto(50, [p(-4000, 45)])).toBe(50);
    expect(velocidadAntesDelImpacto(30, [])).toBe(30);
  });

  it('mínima posterior: solo puntos después del impacto; null si no hay', () => {
    expect(velocidadMinimaPosterior([p(-1000, 0), p(1000, 26), p(4000, 15), p(13000, 28)])).toBe(
      15,
    );
    expect(velocidadMinimaPosterior([p(-1000, 0)])).toBeNull();
  });
});

interface ChoqueReal {
  camion: string;
  impactoUtc: string;
  io247: number;
  puntos: [number, number][];
}

describe('los 15 eventos reales desde el 2026-11-23', () => {
  const reales = JSON.parse(
    readFileSync(new URL('../test/fixtures/choques-2026-11-23.json', import.meta.url), 'utf-8'),
  ) as ChoqueReal[];

  const clasificar = (c: ChoqueReal, esperaAgotada: boolean) => {
    const puntos = c.puntos.map(([offsetMs, speedKmh]) => p(offsetMs, speedKmh));
    const impacto = puntos.find((x) => x.offsetMs === 0)?.speedKmh ?? 0;
    return clasificarChoque({
      velocidadAntesKmh: velocidadAntesDelImpacto(impacto, puntos),
      posteriores: puntos.filter((x) => x.offsetMs > 0),
      esperaAgotada,
    });
  };

  it('son 15 eventos en 4 camiones, 13 con el equipo sin calibrar', () => {
    expect(reales).toHaveLength(15);
    expect(new Set(reales.map((c) => c.camion)).size).toBe(4);
    expect(reales.filter((c) => c.io247 === 6)).toHaveLength(13);
  });

  it('ninguno dispara P0 ni aviso al cliente; los 15 quedan por revisar', () => {
    // Durante la espera ninguno adelanta un P0; agotada, todos por revisar.
    expect(reales.map((c) => clasificar(c, false)).filter((c) => c !== null)).toHaveLength(0);
    const resultado = reales.map((c) => clasificar(c, true));
    expect(resultado.filter((c) => c !== null && avisaAlCliente(c))).toHaveLength(0);
    expect(resultado.filter((c) => c === 'por_revisar')).toHaveLength(15);
  });
});
