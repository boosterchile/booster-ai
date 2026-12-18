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
    ['8A3', 'Scania'], // Scania Argentina
    ['XLE', 'Scania'], // Scania Netherlands
    ['VLU', 'Scania'], // Scania France
    ['SZA', 'Scania'], // Scania Poland
    ['3AX', 'Scania'], // Scania Mexico
    ['YV2', 'Volvo'], // Volvo trucks
    ['YV5', 'Volvo'], // Volvo Trucks incomplete vehicle
    ['YB1', 'Volvo'], // Volvo Trucks Belgium (truck)
    ['YB3', 'Volvo'], // Volvo Trucks Belgium (incomplete vehicle)
    ['9BV', 'Volvo'], // Volvo Trucks Brazil
    ['93K', 'Volvo'], // Volvo Trucks Brazil
    ['4V4', 'Volvo'], // Volvo Trucks North America [conventional] (truck) 1996+
    ['4V5', 'Volvo'], // Volvo Trucks North America [conventional] (incomplete vehicle) 1996+
    ['1M1', 'Mack'], // Mack Truck USA (truck)
    ['1M2', 'Mack'], // Mack Truck USA (incomplete vehicle)
    ['2M1', 'Mack'], // Mack Trucks Canada (truck)
    ['2M2', 'Mack'], // Mack Trucks Canada (incomplete vehicle)
    ['3X1', 'Mack'], // Mack Truck Mexico (truck)
    ['3X2', 'Mack'], // Mack Truck Mexico (incomplete vehicle)
    ['6FM', 'Mack'], // Mack Trucks Australia
    ['1FU', 'Freightliner'], // Freightliner (truck)
    ['1FV', 'Freightliner'], // Freightliner (incomplete vehicle)
    ['2FU', 'Freightliner'], // Freightliner (truck)
    ['2FV', 'Freightliner'], // Freightliner (incomplete vehicle)
    ['3AK', 'Freightliner'], // Freightliner Trucks (truck)
    ['3AL', 'Freightliner'], // Freightliner Trucks (incomplete vehicle)
    ['1HP', 'International'], // International Trucks (complete vehicle - straight truck)
    ['2HP', 'International'], // International Trucks (complete vehicle - straight truck)
    ['2HS', 'International'], // International Trucks (complete vehicle - truck tractor)
    ['2HT', 'International'], // International Trucks (incomplete vehicle - straight truck)
    ['3HA', 'International'], // International Trucks (incomplete vehicle - straight truck)
    ['3HC', 'International'], // International Trucks (complete vehicle - truck tractor)
    ['3HR', 'International'], // International Trucks (complete vehicle - truck)
    // Fila con dos marcas; entra como International por decisión del PO (2026-12-18).
    ['3HS', 'International'], // International Trucks & Caterpillar Trucks (complete vehicle - truck tractor)
    ['JHA', 'Hino'], // Hino truck
    ['JHB', 'Hino'], // Hino incomplete vehicle
    ['JHD', 'Hino'], // Hino
    ['JHF', 'Hino'], // Hino
    ['JHH', 'Hino'], // Hino incomplete vehicle
    ['JH6', 'Hino'], // Hino incomplete vehicle
    ['3HJ', 'Hino'], // Hino Motors Manufacturing Mexico, S.A. de C.V.
    ['5PV', 'Hino'], // Hino incomplete vehicle made by Hino Motors Manufacturing USA
    ['7H4', 'Hino'], // Hino truck
    ['KMC', 'Hyundai'], // Hyundai commercial truck
    ['KME', 'Hyundai'], // Hyundai commercial truck (semi-tractor)
    ['KMJ', 'Hyundai'], // Hyundai minibus/bus
    ['5NT', 'Hyundai'], // Hyundai truck made by HMMA
    ['J8B', 'Chevrolet'], // Chevrolet commercial trucks made by Isuzu (incomplete vehicle - medium duty)
    ['J8C', 'Chevrolet'], // Chevrolet commercial trucks made by Isuzu (truck)
    ['1GB', 'Chevrolet'], // Chevrolet incomplete vehicle
    ['1GC', 'Chevrolet'], // Chevrolet truck
    ['2GC', 'Chevrolet'], // Chevrolet truck
    ['3GC', 'Chevrolet'], // Chevrolet truck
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
    ['3HT: International y Caterpillar', '3HTR4X20005399401'],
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
    ['Mercedes-Benz Actros', 'Mercedes Benz'],
  ])('«%s» coincide con %s', (marca, fabricante) => {
    expect(marcaCoincideConFabricante(marca, fabricante)).toBe(true);
  });

  it.each([
    ['FREIGHLINER', 'Freightliner'],
    ['MACK', 'Scania'],
    ['Benz', 'Mercedes Benz'],
    ['', 'Scania'],
  ])('«%s» no coincide con %s', (marca, fabricante) => {
    expect(marcaCoincideConFabricante(marca, fabricante)).toBe(false);
  });
});
