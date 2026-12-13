import { describe, expect, it } from 'vitest';
import { redondear } from '../src/redondear.js';

/**
 * `.specs/huella-fuente-unica`, criterio 5. La referencia son las fórmulas que
 * repetían `modos/modelado.ts`, `modos/exacto-canbus.ts`, `glec/empty-backhaul.ts`
 * y `ruta/emisiones-ruta.ts` antes de unificarlas, copiadas aquí tal cual: el
 * helper único tiene que dar exactamente el mismo número (`Object.is`), no uno
 * parecido.
 */
const REFERENCIA: Record<2 | 3 | 5, (n: number) => number> = {
  2: (n) => Math.round(n * 100) / 100,
  3: (n) => Math.round(n * 1000) / 1000,
  5: (n) => Math.round(n * 100000) / 100000,
};

/** Generador determinista (LCG) para no depender de Math.random. */
function* numeros(cantidad: number): Generator<number> {
  let semilla = 20261213;
  for (let i = 0; i < cantidad; i++) {
    semilla = (semilla * 1103515245 + 12345) % 2147483648;
    const escala = 10 ** ((semilla % 9) - 3);
    yield ((semilla / 2147483648) * 2 - 1) * escala;
  }
}

const BORDES = [
  0,
  -0,
  0.5,
  -0.5,
  0.005,
  0.015,
  0.0005,
  0.00005,
  1.005,
  2.675,
  1.0005,
  453.6,
  3.2399999999999998,
  -2.675,
  1e-9,
  123456789.123456,
  Number.MAX_SAFE_INTEGER / 1000,
];

describe('redondear: mismo resultado que los helpers que reemplaza', () => {
  for (const decimales of [2, 3, 5] as const) {
    it(`${decimales} decimales: bordes y 5.000 valores pseudoaleatorios`, () => {
      for (const n of [...BORDES, ...numeros(5000)]) {
        expect(Object.is(redondear(n, decimales), REFERENCIA[decimales](n)), String(n)).toBe(true);
      }
    });
  }
});
