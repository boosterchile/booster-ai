import { describe, expect, it } from 'vitest';
import {
  type PosicionConocida,
  esCamionDetenido,
  evaluarEvidenciaEntrega,
  tieneEvidenciaDePosicion,
} from './evidencia-entrega.js';

const DESTINO = { lat: -33.5112, lng: -70.7526 };
const AHORA = new Date('2026-11-30T15:00:00.000Z');

function posicion(over: Partial<PosicionConocida> = {}): PosicionConocida {
  return {
    lat: DESTINO.lat,
    lng: DESTINO.lng,
    timestamp: new Date(AHORA.getTime() - 30_000),
    fuente: 'movil',
    speedKmh: 0,
    ...over,
  };
}

describe('evaluarEvidenciaEntrega', () => {
  it('con la posición dentro del radio del destino hay evidencia', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: posicion({ lat: DESTINO.lat + 0.0003 }),
      destino: DESTINO,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('en_destino');
    expect(r.distanciaM).toBeGreaterThan(20);
    expect(r.distanciaM).toBeLessThan(50);
    expect(r.fuente).toBe('movil');
    expect(tieneEvidenciaDePosicion(r.estado)).toBe(true);
  });

  it('el borde del radio cuenta como en el destino', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: posicion(),
      destino: DESTINO,
      radioM: 0.5,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('en_destino');
    expect(r.distanciaM).toBe(0);
  });

  it('confirmada lejos del destino queda sin evidencia de posición', () => {
    // Plaza de Armas de Santiago: a unos 12 km del destino en Maipú.
    const r = evaluarEvidenciaEntrega({
      posicion: posicion({ lat: -33.4372, lng: -70.6506, fuente: 'teltonika' }),
      destino: DESTINO,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('lejos');
    expect(r.distanciaM).toBeGreaterThan(10_000);
    expect(r.fuente).toBe('teltonika');
    expect(r.posicion).toEqual({ lat: -33.4372, lng: -70.6506 });
    expect(tieneEvidenciaDePosicion(r.estado)).toBe(false);
  });

  it('sin posición no hay evidencia y no se inventa distancia', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: null,
      destino: DESTINO,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r).toEqual({ estado: 'sin_posicion', distanciaM: null, posicion: null, fuente: null });
    expect(tieneEvidenciaDePosicion(r.estado)).toBe(false);
  });

  it('una posición vieja no sirve de evidencia', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: posicion({ timestamp: new Date(AHORA.getTime() - 301_000) }),
      destino: DESTINO,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('sin_posicion');
  });

  it('una posición 0,0 (sin fix) es sin posición, no «lejos»', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: posicion({ lat: 0, lng: 0 }),
      destino: DESTINO,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('sin_posicion');
  });

  it('sin destino geocodificado no se puede comparar: queda sin evidencia', () => {
    const r = evaluarEvidenciaEntrega({
      posicion: posicion(),
      destino: null,
      radioM: 300,
      ahora: AHORA,
      vigenciaMs: 300_000,
    });
    expect(r.estado).toBe('sin_destino');
    expect(r.distanciaM).toBeNull();
    // La posición se conserva: es un hecho medido aunque no haya con qué compararla.
    expect(r.posicion).toEqual({ lat: DESTINO.lat, lng: DESTINO.lng });
    expect(tieneEvidenciaDePosicion(r.estado)).toBe(false);
  });
});

describe('esCamionDetenido', () => {
  it('detenido con velocidad nula o bajo el umbral', () => {
    expect(esCamionDetenido(posicion({ speedKmh: 0 }))).toBe(true);
    expect(esCamionDetenido(posicion({ speedKmh: 4.9 }))).toBe(true);
    expect(esCamionDetenido(posicion({ speedKmh: null }))).toBe(true);
  });

  it('en marcha sobre el umbral', () => {
    expect(esCamionDetenido(posicion({ speedKmh: 12 }))).toBe(false);
  });

  it('sin posición no se afirma que esté detenido', () => {
    expect(esCamionDetenido(null)).toBe(false);
  });
});
