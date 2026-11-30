import { describe, expect, it } from 'vitest';
import { calcularLiquidacionV4 } from './liquidacion-v4.js';
import { COMISION_MAXIMA_PCT_OFERTA, precioViajeDesdeNeto } from './precio-desde-neto.js';

/**
 * ADR-095 §3: en «Pido ofertas» el transportista oferta lo que quiere
 * recibir (R) y el sistema calcula el precio del viaje (P). Dinero: prueba
 * primero.
 */
describe('precioViajeDesdeNeto', () => {
  it('el ejemplo de ADR-095: 95.000 con 5 % es un viaje de 100.000 y 5.000 de comisión', () => {
    expect(precioViajeDesdeNeto({ netoTransportistaClp: 95_000, comisionPct: 5 })).toEqual({
      precioViajeClp: 100_000,
      comisionClp: 5_000,
      netoTransportistaClp: 95_000,
    });
  });

  it('sin comisión el precio es lo ofertado', () => {
    expect(precioViajeDesdeNeto({ netoTransportistaClp: 123_457, comisionPct: 0 })).toEqual({
      precioViajeClp: 123_457,
      comisionClp: 0,
      netoTransportistaClp: 123_457,
    });
  });

  it('la liquidación del precio calculado deja al transportista exactamente lo que ofertó', () => {
    const tasas = [0.5, 1, 3.33, 5, 7.5, 10, 12, 19.99, 20, 33.33, 49.99, 50];
    const netos = [1, 2, 3, 7, 99, 100, 101, 949, 9_999, 95_000, 123_457, 209_000, 1_000_001];
    for (const comisionPct of tasas) {
      for (const neto of netos) {
        const r = precioViajeDesdeNeto({ netoTransportistaClp: neto, comisionPct });
        const liquidacion = calcularLiquidacionV4({
          precioViajeClp: r.precioViajeClp,
          comisionPct,
        });
        const caso = `neto ${neto} con ${comisionPct} %`;
        expect(liquidacion.precioTransportistaClp, caso).toBe(neto);
        expect(liquidacion.comisionClp, caso).toBe(r.comisionClp);
        expect(r.precioViajeClp - r.comisionClp, caso).toBe(neto);
        // A lo más un peso de la fórmula del ADR, P = R / (1 − tasa).
        expect(Math.abs(r.precioViajeClp - neto / (1 - comisionPct / 100)), caso).toBeLessThan(1.5);
      }
    }
  });

  it('a más neto, nunca menos precio (dos ofertas se ordenan igual para las dos partes)', () => {
    let anterior = 0;
    for (let neto = 1; neto <= 3_000; neto++) {
      const { precioViajeClp } = precioViajeDesdeNeto({
        netoTransportistaClp: neto,
        comisionPct: 12,
      });
      expect(precioViajeClp).toBeGreaterThanOrEqual(anterior);
      anterior = precioViajeClp;
    }
  });

  it('rechaza entradas inválidas en vez de devolver un monto', () => {
    const invalidas = [
      { netoTransportistaClp: 0, comisionPct: 5 },
      { netoTransportistaClp: -1, comisionPct: 5 },
      { netoTransportistaClp: 1000.5, comisionPct: 5 },
      { netoTransportistaClp: Number.NaN, comisionPct: 5 },
      { netoTransportistaClp: 1000, comisionPct: -1 },
      { netoTransportistaClp: 1000, comisionPct: Number.NaN },
      { netoTransportistaClp: 1000, comisionPct: COMISION_MAXIMA_PCT_OFERTA + 0.01 },
    ];
    for (const entrada of invalidas) {
      expect(() => precioViajeDesdeNeto(entrada), JSON.stringify(entrada)).toThrow(
        /precioViajeDesdeNeto/,
      );
    }
  });
});
