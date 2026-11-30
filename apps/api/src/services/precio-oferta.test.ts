import { describe, expect, it } from 'vitest';
import { precioOfertaTransportista } from './precio-oferta.js';

describe('precioOfertaTransportista (ADR-094, frente 3)', () => {
  it('carga con tasa congelada: la oferta es el precio del viaje menos la comisión', () => {
    // Criterio 1 de la spec: precio 100.000 y tasa 5 % → el transportista recibe 95.000 netos.
    expect(
      precioOfertaTransportista({ precioPublicadoClp: 100_000, comisionPctAplicada: '5.00' }),
    ).toBe(95_000);
  });

  it('redondea la comisión a pesos enteros igual que la liquidación v4', () => {
    // 333.333 × 7,5 % = 24.999,975 → comisión 25.000 → 308.333.
    expect(
      precioOfertaTransportista({ precioPublicadoClp: 333_333, comisionPctAplicada: '7.50' }),
    ).toBe(308_333);
  });

  it('tasa 0: recibe el precio completo', () => {
    expect(
      precioOfertaTransportista({ precioPublicadoClp: 100_000, comisionPctAplicada: '0.00' }),
    ).toBe(100_000);
  });

  it('carga sin tasa congelada (publicada antes de la regla): el precio publicado, sin cambio', () => {
    expect(
      precioOfertaTransportista({ precioPublicadoClp: 250_000, comisionPctAplicada: null }),
    ).toBe(250_000);
  });

  it('sin precio publicado no inventa uno', () => {
    expect(
      precioOfertaTransportista({ precioPublicadoClp: null, comisionPctAplicada: '5.00' }),
    ).toBeNull();
  });

  it('una tasa guardada que no es un número entre 0 y 100 es un error, no un monto', () => {
    for (const tasa of ['abc', '-1', '101']) {
      expect(() =>
        precioOfertaTransportista({ precioPublicadoClp: 100_000, comisionPctAplicada: tasa }),
      ).toThrow();
    }
  });
});
