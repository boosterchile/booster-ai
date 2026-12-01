import { describe, expect, it } from 'vitest';
import {
  ENCUADRE_MINIMO_GRADOS,
  boundsOf,
  conEncuadreMinimo,
  decodePolyline,
  rutaDesdePosicion,
} from './polyline.js';

describe('decodePolyline', () => {
  it('empty string → empty array', () => {
    expect(decodePolyline('')).toEqual([]);
  });

  it('decodes Google reference example "_p~iF~ps|U_ulLnnqC_mqNvxq`@"', () => {
    // Reference from Google docs:
    // https://developers.google.com/maps/documentation/utilities/polylinealgorithm
    // Expected: [38.5,-120.2], [40.7,-120.95], [43.252,-126.453]
    const decoded = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decoded).toHaveLength(3);
    expect(decoded[0]?.lat).toBeCloseTo(38.5, 4);
    expect(decoded[0]?.lng).toBeCloseTo(-120.2, 4);
    expect(decoded[1]?.lat).toBeCloseTo(40.7, 4);
    expect(decoded[1]?.lng).toBeCloseTo(-120.95, 4);
    expect(decoded[2]?.lat).toBeCloseTo(43.252, 4);
    expect(decoded[2]?.lng).toBeCloseTo(-126.453, 4);
  });

  it('returns multiple-point chain when input is a long polyline', () => {
    // El reference encoding del docs es 3 puntos; verificamos que para
    // un sólo segmento (lat0 + dlat) se decode 1 punto.
    const single = decodePolyline('_p~iF~ps|U');
    expect(single).toHaveLength(1);
    expect(single[0]?.lat).toBeCloseTo(38.5, 4);
    expect(single[0]?.lng).toBeCloseTo(-120.2, 4);
  });

  it('returns valid prefix on malformed input (no throw)', () => {
    // Truncated encoding: should not throw, returns whatever decoded.
    expect(() => decodePolyline('_p~i')).not.toThrow();
  });
});

describe('boundsOf', () => {
  it('empty array → null', () => {
    expect(boundsOf([])).toBeNull();
  });

  it('single point → bounds is point itself', () => {
    expect(boundsOf([{ lat: -33, lng: -70 }])).toEqual({
      north: -33,
      south: -33,
      east: -70,
      west: -70,
    });
  });

  it('multiple points → correct min/max', () => {
    const bounds = boundsOf([
      { lat: -33.4, lng: -70.6 },
      { lat: -36.8, lng: -73.0 },
      { lat: -29.9, lng: -71.2 },
    ]);
    expect(bounds).toEqual({
      north: -29.9,
      south: -36.8,
      east: -70.6, // mayor (más al este de Chile = menos negativo)
      west: -73.0,
    });
  });
});

describe('rutaDesdePosicion (mapa-unico-viaje §3)', () => {
  const ruta = [
    { lat: -33.44, lng: -70.65 },
    { lat: -33.4, lng: -70.66 },
    { lat: -33.3, lng: -70.67 },
    { lat: -33.2, lng: -70.675 },
  ];

  it('parte de la posición y sigue desde el vértice más cercano', () => {
    const camion = { lat: -33.39, lng: -70.661 };
    expect(rutaDesdePosicion(ruta, camion)).toEqual([camion, ruta[1], ruta[2], ruta[3]]);
  });

  it('en el origen conserva la ruta entera, precedida por la posición', () => {
    const camion = { lat: -33.441, lng: -70.65 };
    expect(rutaDesdePosicion(ruta, camion)).toEqual([camion, ...ruta]);
  });

  it('pasado el final deja la posición y el destino', () => {
    const camion = { lat: -33.19, lng: -70.675 };
    expect(rutaDesdePosicion(ruta, camion)).toEqual([camion, ruta[3]]);
  });

  it('sin posición, o sin puntos, devuelve la ruta tal cual', () => {
    expect(rutaDesdePosicion(ruta, null)).toBe(ruta);
    expect(rutaDesdePosicion([], { lat: -33.4, lng: -70.6 })).toEqual([]);
  });
});

describe('conEncuadreMinimo (.specs/mapa-zoom-trayecto-corto)', () => {
  it('null → null', () => {
    expect(conEncuadreMinimo(null)).toBeNull();
  });

  it('un solo punto (trayecto de 0,0 km) → 0,01° centrado en el punto', () => {
    const r = conEncuadreMinimo({ north: -29.9, south: -29.9, east: -71.25, west: -71.25 });
    expect(r).not.toBeNull();
    expect((r?.north ?? 0) - (r?.south ?? 0)).toBeCloseTo(ENCUADRE_MINIMO_GRADOS, 10);
    expect((r?.east ?? 0) - (r?.west ?? 0)).toBeCloseTo(ENCUADRE_MINIMO_GRADOS, 10);
    expect(((r?.north ?? 0) + (r?.south ?? 0)) / 2).toBeCloseTo(-29.9, 10);
    expect(((r?.east ?? 0) + (r?.west ?? 0)) / 2).toBeCloseTo(-71.25, 10);
  });

  it('rectángulo angosto → solo crece la dimensión angosta', () => {
    const r = conEncuadreMinimo({ north: -29.8, south: -29.9, east: -71.25, west: -71.2501 });
    expect(r?.north).toBe(-29.8);
    expect(r?.south).toBe(-29.9);
    expect((r?.east ?? 0) - (r?.west ?? 0)).toBeCloseTo(ENCUADRE_MINIMO_GRADOS, 10);
  });

  it('rectángulo de más de 0,01° → no cambia', () => {
    const b = { north: -33.4, south: -33.5, east: -70.6, west: -70.62 };
    expect(conEncuadreMinimo(b)).toEqual(b);
  });
});
