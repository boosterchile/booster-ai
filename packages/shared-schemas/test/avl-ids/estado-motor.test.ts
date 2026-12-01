import { describe, expect, it } from 'vitest';
import { resolverEstadoMotor } from '../../src/avl-ids/index.js';

/**
 * Regla de `.specs/indicador-motor-en-vivo/spec.md` §3. Los voltajes de los
 * casos salen de prod (2026-12-01): 24,9 V es VFZH68 con el contacto puesto y
 * el motor detenido; 27,8 V, VFZH68 con el alternador cargando; 28,4 V, KZBB26
 * recién apagado.
 */
const AHORA = new Date('2026-12-01T14:38:00Z');

function hace(segundos: number): Date {
  return new Date(AHORA.getTime() - segundos * 1000);
}

function resolver(
  io: Record<string, number>,
  opciones: { velocidadKmh?: number | null; edadSegundos?: number } = {},
) {
  return resolverEstadoMotor({
    io,
    velocidadKmh: opciones.velocidadKmh ?? 0,
    timestampDevice: hace(opciones.edadSegundos ?? 10),
    ahora: AHORA,
  });
}

describe('resolverEstadoMotor — orden de las reglas', () => {
  it('RPM > 0 con la llave en 1 → en marcha por las RPM', () => {
    expect(resolver({ '85': 703, '239': 1, '66': 13_800 })).toEqual({
      estado: 'en_marcha',
      fuente: 'rpm',
      razon: null,
    });
  });

  it('RPM > 0 con la llave en 0 y el alternador cargando (KZXB64) → en marcha por las RPM', () => {
    expect(resolver({ '85': 1_200, '239': 0, '66': 28_600 })).toEqual({
      estado: 'en_marcha',
      fuente: 'rpm',
      razon: null,
    });
  });

  it('RPM pegada con la llave en 0 y 0 V (FHJS10 14:52:51) → apagado', () => {
    expect(resolver({ '85': 703, '239': 0, '66': 0 })).toEqual({
      estado: 'apagado',
      fuente: 'ignicion',
      razon: null,
    });
  });

  it('RPM con la llave en 0 sin carga (JWTH77 tras apagar, 12,9 V) → apagado', () => {
    expect(resolver({ '85': 650, '239': 0, '66': 12_900 }).estado).toBe('apagado');
  });

  it('RPM con la llave en 0 sin carga en 24 V (24,9 V) → apagado', () => {
    expect(resolver({ '85': 650, '239': 0, '66': 24_900 }).estado).toBe('apagado');
  });

  it('RPM con la llave en 0 y sin voltaje en el punto → apagado', () => {
    expect(resolver({ '85': 650, '239': 0 }).estado).toBe('apagado');
  });

  it('RPM con la llave en 0 sin carga pero andando a 60 km/h → en marcha por la velocidad', () => {
    expect(resolver({ '85': 650, '239': 0, '66': 0 }, { velocidadKmh: 60 })).toEqual({
      estado: 'en_marcha',
      fuente: 'movimiento',
      razon: null,
    });
  });

  it('más de 5 km/h → en marcha por la velocidad, aunque la llave diga 0', () => {
    expect(resolver({ '239': 0 }, { velocidadKmh: 60 })).toEqual({
      estado: 'en_marcha',
      fuente: 'movimiento',
      razon: null,
    });
  });

  it('5 km/h exactos no cuentan como movimiento', () => {
    expect(resolver({ '239': 0 }, { velocidadKmh: 5 }).estado).toBe('apagado');
  });

  it('llave en 0 → apagado, aunque el voltaje siga alto tras apagar (28,4 V)', () => {
    expect(resolver({ '239': 0, '66': 28_440 })).toEqual({
      estado: 'apagado',
      fuente: 'ignicion',
      razon: null,
    });
  });

  it('RPM 0 con 27,8 V (24 V) → en marcha por el voltaje: RPM 0 no prueba nada', () => {
    expect(resolver({ '85': 0, '239': 1, '66': 27_800 })).toEqual({
      estado: 'en_marcha',
      fuente: 'voltaje',
      razon: null,
    });
  });

  it('27,0 V exactos en 24 V → cargando', () => {
    expect(resolver({ '239': 1, '66': 27_000 }).estado).toBe('en_marcha');
  });

  it('llave en 1 con 24,9 V → contacto puesto (VFZH68 a las 11:19)', () => {
    expect(resolver({ '85': 0, '239': 1, '66': 24_891 })).toEqual({
      estado: 'contacto_puesto',
      fuente: 'ignicion',
      razon: null,
    });
  });

  it('12 V: 13,6 V → en marcha; 13,4 V con la llave en 1 → contacto puesto', () => {
    expect(resolver({ '239': 1, '66': 13_600 }).estado).toBe('en_marcha');
    expect(resolver({ '239': 1, '66': 13_400 }).estado).toBe('contacto_puesto');
  });

  it('voltaje cargando sin llave (sin IO 239) → en marcha por el voltaje', () => {
    expect(resolver({ '66': 28_600 })).toEqual({
      estado: 'en_marcha',
      fuente: 'voltaje',
      razon: null,
    });
  });

  it('voltaje fuera de rango (0 V, 40 V) no cuenta', () => {
    expect(resolver({ '239': 1, '66': 0 }).estado).toBe('contacto_puesto');
    expect(resolver({ '239': 1, '66': 40_000 }).estado).toBe('contacto_puesto');
    expect(resolver({ '66': 5_000 }).estado).toBe('sin_dato');
  });

  it('sin RPM, velocidad, llave ni voltaje → sin dato', () => {
    expect(resolver({}, { velocidadKmh: null })).toEqual({
      estado: 'sin_dato',
      fuente: null,
      razon: null,
    });
  });

  it('valores no binarios en la llave se ignoran', () => {
    expect(resolver({ '239': 2 }).estado).toBe('sin_dato');
  });
});

describe('resolverEstadoMotor — vigencia del último dato', () => {
  it('contacto puesto con 6 minutos de silencio → sin dato reciente', () => {
    expect(resolver({ '239': 1, '66': 24_900 }, { edadSegundos: 6 * 60 })).toEqual({
      estado: 'sin_dato',
      fuente: null,
      razon: 'sin_reporte_reciente',
    });
  });

  it('en marcha con 19 minutos de silencio → sin dato reciente', () => {
    expect(resolver({ '85': 700 }, { edadSegundos: 19 * 60 }).razon).toBe('sin_reporte_reciente');
  });

  it('en marcha con 5 minutos justos → sigue en marcha', () => {
    expect(resolver({ '85': 700 }, { edadSegundos: 5 * 60 }).estado).toBe('en_marcha');
  });

  it('apagado con 60 minutos → apagado; con 70 → sin dato reciente', () => {
    expect(resolver({ '239': 0 }, { edadSegundos: 60 * 60 }).estado).toBe('apagado');
    expect(resolver({ '239': 0 }, { edadSegundos: 70 * 60 })).toEqual({
      estado: 'sin_dato',
      fuente: null,
      razon: 'sin_reporte_reciente',
    });
  });

  it('un punto con fecha futura (reloj del equipo adelantado) cuenta como reciente', () => {
    expect(resolver({ '85': 700 }, { edadSegundos: -30 }).estado).toBe('en_marcha');
  });
});
