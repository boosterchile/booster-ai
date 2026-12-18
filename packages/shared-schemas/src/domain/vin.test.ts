import { describe, expect, it } from 'vitest';
import {
  MENSAJE_VIN,
  fabricanteDesdeVin,
  marcaCoincideConFabricante,
  normalizarVin,
  vinInputSchema,
  vinSchema,
} from './vin.js';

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

/**
 * `.specs/vin-ficha-camion` criterio 7. La referencia son las filas del
 * registro público de códigos de fabricante (Wikibooks, «World Manufacturer
 * Identifier (WMI)», leído el 2026-12-18), copiadas acá a mano; el resto del
 * VIN es relleno. Ningún caso sale del VIN real de un camión de la flota.
 */
describe('fabricanteDesdeVin', () => {
  it.each([
    ['YS2', 'Scania'], // Scania commercial vehicles (Södertälje factory)
    ['9BS', 'Scania'], // Scania Brazil
    ['XLE', 'Scania'], // Scania Netherlands
    ['YV2', 'Volvo'], // Volvo trucks
    ['9BV', 'Volvo'], // Volvo Trucks Brazil
    ['93K', 'Volvo'], // Volvo Trucks Brazil
    ['4V4', 'Volvo'], // Volvo Trucks North America [conventional] (truck) 1996+
    ['1M1', 'Mack'], // Mack Truck USA (truck)
    ['1M2', 'Mack'], // Mack Truck USA (incomplete vehicle)
    ['1FU', 'Freightliner'], // Freightliner (truck)
    ['3AK', 'Freightliner'], // Freightliner Trucks (truck)
    ['3AL', 'Freightliner'], // Freightliner Trucks (incomplete vehicle)
    ['2HS', 'International'], // International Trucks (complete vehicle - truck tractor)
    ['3HA', 'International'], // International Trucks (incomplete vehicle - straight truck)
    ['3HC', 'International'], // International Trucks (complete vehicle - truck tractor)
    ['JHD', 'Hino'], // Hino
    ['JHH', 'Hino'], // Hino incomplete vehicle
    ['KMC', 'Hyundai'], // Hyundai commercial truck
    ['KME', 'Hyundai'], // Hyundai commercial truck (semi-tractor)
    ['J8B', 'Chevrolet'], // Chevrolet commercial trucks made by Isuzu (incomplete vehicle - medium duty)
    ['8GG', 'Chevrolet'], // Chevrolet Chile
    ['9BG', 'Chevrolet'], // Chevrolet Brazil
  ])('%s → %s', (codigo, fabricante) => {
    expect(fabricanteDesdeVin(`${codigo}R4X20005399401`)).toBe(fabricante);
  });

  it('normaliza antes de leer el código', () => {
    expect(fabricanteDesdeVin(' ys2r4x2000 5399401 ')).toBe('Scania');
  });

  it.each([
    ['código que no está en la tabla', 'ZZZR4X20005399401'],
    // Filas del registro que nombran más de una marca: quedan fuera.
    ['JAL: Isuzu, Chevrolet e Hino', 'JALR4X20005399401'],
    ['1HT: International, Caterpillar y Chevrolet', '1HTR4X20005399401'],
    ['3HS: International y Caterpillar', '3HSR4X20005399401'],
    ['KMF: Hyundai y Bering', 'KMFR4X20005399401'],
    ['VG6: Renault y Mack', 'VG6R4X20005399401'],
  ])('devuelve null con %s', (_caso, vin) => {
    expect(fabricanteDesdeVin(vin)).toBeNull();
  });

  it.each([
    ['16 caracteres', 'YS2R4X2000539940'],
    ['con O', 'YS2R4X2000539940O'],
    ['vacío', ''],
  ])('devuelve null con un VIN inválido: %s', (_caso, vin) => {
    expect(fabricanteDesdeVin(vin)).toBeNull();
  });
});

describe('marcaCoincideConFabricante', () => {
  it.each([
    ['SCANIA', 'Scania'],
    [' scania ', 'Scania'],
    ['Scania R450', 'Scania'],
    ['Volvo Trucks', 'Volvo'],
  ])('«%s» coincide con %s', (marca, fabricante) => {
    expect(marcaCoincideConFabricante(marca, fabricante)).toBe(true);
  });

  it.each([
    ['FREIGHLINER', 'Freightliner'],
    ['MACK', 'Scania'],
    ['', 'Scania'],
  ])('«%s» no coincide con %s', (marca, fabricante) => {
    expect(marcaCoincideConFabricante(marca, fabricante)).toBe(false);
  });
});
