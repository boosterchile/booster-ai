import { describe, expect, it } from 'vitest';
import { MENSAJE_VIN, normalizarVin, vinInputSchema, vinSchema } from './vin.js';

/**
 * Dígito verificador norteamericano (49 CFR 565), escrito acá aparte del
 * código que se prueba: sirve para comprobar que el VIN del caso europeo
 * NO lo cumple y aun así es válido.
 */
function digitoVerificadorNorteamericano(vin: string): string {
  const valores: Record<string, number> = {
    A: 1,
    B: 2,
    C: 3,
    D: 4,
    E: 5,
    F: 6,
    G: 7,
    H: 8,
    J: 1,
    K: 2,
    L: 3,
    M: 4,
    N: 5,
    P: 7,
    R: 9,
    S: 2,
    T: 3,
    U: 4,
    V: 5,
    W: 6,
    X: 7,
    Y: 8,
    Z: 9,
  };
  const pesos = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 17; i += 1) {
    const caracter = vin.charAt(i);
    const valor = /\d/.test(caracter) ? Number(caracter) : (valores[caracter] ?? 0);
    suma += valor * (pesos[i] ?? 0);
  }
  const resto = suma % 11;
  return resto === 10 ? 'X' : String(resto);
}

/** 17 caracteres válidos; el noveno no cumple el dígito norteamericano. */
const VIN_SIN_DIGITO_VERIFICADOR = 'YS2R4X20005399401';

describe('normalizarVin', () => {
  it('quita espacios y guiones y pasa a mayúsculas', () => {
    expect(normalizarVin(' ys2r4x2-0005 399401 ')).toBe('YS2R4X20005399401');
  });
});

describe('vinSchema', () => {
  it('acepta 17 caracteres válidos y los devuelve normalizados', () => {
    const parsed = vinSchema.safeParse('ys2r4x20005399401');
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toBe('YS2R4X20005399401');
    }
  });

  it('acepta un VIN cuyo noveno carácter no es el dígito verificador norteamericano', () => {
    expect(VIN_SIN_DIGITO_VERIFICADOR.charAt(8)).not.toBe(
      digitoVerificadorNorteamericano(VIN_SIN_DIGITO_VERIFICADOR),
    );
    expect(vinSchema.safeParse(VIN_SIN_DIGITO_VERIFICADOR).success).toBe(true);
  });

  it.each([
    ['16 caracteres', 'YS2R4X2000539940'],
    ['18 caracteres', 'YS2R4X200053994012'],
    ['con I', 'YS2R4X2000539940I'],
    ['con O', 'YS2R4X2000539940O'],
    ['con Q', 'YS2R4X2000539940Q'],
    ['con un símbolo', 'YS2R4X2000539940*'],
    ['vacío', ''],
  ])('rechaza %s con el mensaje único', (_caso, valor) => {
    const parsed = vinSchema.safeParse(valor);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe(MENSAJE_VIN);
    }
  });

  it('rechaza lo que no es texto con el mensaje único', () => {
    const parsed = vinSchema.safeParse(12345);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe(MENSAJE_VIN);
    }
  });
});

describe('vinInputSchema', () => {
  it('acepta null y omitido', () => {
    expect(vinInputSchema.parse(null)).toBeNull();
    expect(vinInputSchema.parse(undefined)).toBeUndefined();
  });
});
