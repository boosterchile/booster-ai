import { describe, expect, it } from 'vitest';
import { calcularLiquidacionV4 } from './liquidacion-v4.js';
import { maximoNetoTransportista, precioDeOfertaDeTransportista } from './oferta-de-precio.js';

describe('precioDeOfertaDeTransportista (ADR-095 §3, «Pido ofertas»)', () => {
  it('con 5 % y una oferta de 95.000, el generador ve 100.000 y la comisión es 5.000', () => {
    expect(
      precioDeOfertaDeTransportista({ netoClp: 95_000, comisionPct: 5, precioMaximoClp: null }),
    ).toEqual({ ok: true, precioViajeClp: 100_000, comisionClp: 5_000, netoClp: 95_000 });
  });

  it('con máximo de 100.000, el transportista ve 95.000 como tope y 95.000 se acepta', () => {
    expect(maximoNetoTransportista({ precioMaximoClp: 100_000, comisionPct: 5 })).toBe(95_000);
    expect(
      precioDeOfertaDeTransportista({ netoClp: 95_000, comisionPct: 5, precioMaximoClp: 100_000 }),
    ).toMatchObject({ ok: true, precioViajeClp: 100_000 });
  });

  it('una oferta un peso sobre el tope se rechaza', () => {
    expect(
      precioDeOfertaDeTransportista({ netoClp: 95_001, comisionPct: 5, precioMaximoClp: 100_000 }),
    ).toEqual({ ok: false, motivo: 'sobre_el_maximo', maximoNetoClp: 95_000 });
  });

  it('sin máximo no hay tope', () => {
    expect(maximoNetoTransportista({ precioMaximoClp: null, comisionPct: 5 })).toBeNull();
    expect(
      precioDeOfertaDeTransportista({ netoClp: 9_500_000, comisionPct: 5, precioMaximoClp: null }),
    ).toMatchObject({ ok: true, precioViajeClp: 10_000_000 });
  });

  it.each([0, -1, 1.5, Number.NaN])('un neto de %s no es una oferta', (netoClp) => {
    expect(
      precioDeOfertaDeTransportista({ netoClp, comisionPct: 5, precioMaximoClp: null }),
    ).toEqual({ ok: false, motivo: 'neto_invalido' });
  });

  it('una tasa fuera de rango lanza: es un error de quien llama, no del transportista', () => {
    expect(() =>
      precioDeOfertaDeTransportista({ netoClp: 95_000, comisionPct: 60, precioMaximoClp: null }),
    ).toThrow();
  });

  it('todo neto hasta el tope se acepta, su precio no pasa del máximo y liquida ese neto', () => {
    const tasas = [0, 0.5, 1, 3.33, 5, 7.5, 10, 12, 19.99, 20, 33.33, 49.99, 50];
    // Sin `expect` dentro del recorrido: son más de 100.000 casos y la
    // aserción de vitest por caso lo hace lento con cobertura. Los que fallan
    // se juntan y se afirman una vez.
    const fallas: string[] = [];
    let revisadas = 0;
    for (const comisionPct of tasas) {
      for (let precioMaximoClp = 1; precioMaximoClp <= 3_000; precioMaximoClp += 1) {
        const caso = `máximo ${precioMaximoClp}, tasa ${comisionPct}`;
        const tope = maximoNetoTransportista({ precioMaximoClp, comisionPct });
        if (tope === null) {
          fallas.push(`${caso}: sin tope`);
          continue;
        }
        for (const netoClp of [tope, tope - 1, Math.ceil(tope / 2), 1]) {
          // Con máximos de pocos pesos el tope puede ser 0: no hay oferta posible.
          if (netoClp <= 0 || netoClp > tope) {
            continue;
          }
          const r = precioDeOfertaDeTransportista({ netoClp, comisionPct, precioMaximoClp });
          revisadas += 1;
          if (!r.ok) {
            fallas.push(`${caso}: rechazó ${netoClp}`);
          } else if (r.precioViajeClp > precioMaximoClp) {
            fallas.push(`${caso}: ${netoClp} da ${r.precioViajeClp}, sobre el máximo`);
          } else if (
            calcularLiquidacionV4({ precioViajeClp: r.precioViajeClp, comisionPct })
              .precioTransportistaClp !== netoClp
          ) {
            fallas.push(`${caso}: ${r.precioViajeClp} no liquida ${netoClp}`);
          }
        }
        if (precioDeOfertaDeTransportista({ netoClp: tope + 1, comisionPct, precioMaximoClp }).ok) {
          fallas.push(`${caso}: aceptó ${tope + 1}, sobre el tope`);
        }
      }
    }
    expect(fallas.slice(0, 10)).toEqual([]);
    expect(revisadas).toBeGreaterThan(100_000);
  });
});
