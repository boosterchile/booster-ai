import { z } from 'zod';

/**
 * VIN del vehículo (`.specs/vin-ficha-camion/spec.md`). Se valida solo la
 * forma: 17 caracteres, letras y dígitos, sin I, O ni Q. El dígito
 * verificador del noveno carácter no se comprueba.
 */
export const MENSAJE_VIN = 'El VIN tiene 17 caracteres, con letras y números, sin I, O ni Q.';

/** Misma expresión que el CHECK `chk_vehiculos_vin` de la tabla `vehiculos`. */
export const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Quita espacios y guiones y pasa a mayúsculas. No valida. */
export function normalizarVin(texto: string): string {
  return texto.replace(/[\s-]/g, '').toUpperCase();
}

/** Texto → VIN normalizado. Todo rechazo usa `MENSAJE_VIN`. */
export const vinSchema = z
  .string({ message: MENSAJE_VIN })
  .transform(normalizarVin)
  .pipe(z.string().regex(VIN_REGEX, { message: MENSAJE_VIN }));

/** Cuerpo de alta y edición: `null` borra el VIN; omitido no lo toca. */
export const vinInputSchema = vinSchema.nullable().optional();

export type Vin = z.infer<typeof vinSchema>;

/**
 * Fabricante según los caracteres 1 a 3 del VIN (código de fabricante).
 *
 * Fuente: Wikibooks, «Vehicle Identification Numbers (VIN codes) / World
 * Manufacturer Identifier (WMI)», leída el 2026-12-18. Solo entran filas
 * que nombran una sola marca de las que hay en la flota. Quedan fuera las
 * que nombran varias (por ejemplo `JAL`: Isuzu, Chevrolet e Hino; `1HS`
 * y `3HT`: International y Caterpillar; `1HT`: esas dos y Chevrolet;
 * `KMF`: Hyundai y Bering; `VG6`: Renault y Mack). La excepción es `3HS`
 * (International y Caterpillar), que entra como International por
 * decisión del PO: es el código del International de la flota.
 * Comprobados contra VIN reales de la flota el 2026-12-18: `9BS`, `1M1`
 * y `3HS`. El resto sale solo del registro.
 */
const FABRICANTE_POR_CODIGO: Readonly<Record<string, string>> = {
  // Scania
  YS2: 'Scania',
  '9BS': 'Scania',
  '8A3': 'Scania',
  XLE: 'Scania',
  VLU: 'Scania',
  SZA: 'Scania',
  '3AX': 'Scania',
  // Volvo (camiones)
  YV2: 'Volvo',
  YV5: 'Volvo',
  YB1: 'Volvo',
  YB3: 'Volvo',
  '9BV': 'Volvo',
  '93K': 'Volvo',
  '4V4': 'Volvo',
  '4V5': 'Volvo',
  // Mack
  '1M1': 'Mack',
  '1M2': 'Mack',
  '2M1': 'Mack',
  '2M2': 'Mack',
  '3X1': 'Mack',
  '3X2': 'Mack',
  '6FM': 'Mack',
  // Freightliner
  '1FU': 'Freightliner',
  '1FV': 'Freightliner',
  '2FU': 'Freightliner',
  '2FV': 'Freightliner',
  '3AK': 'Freightliner',
  '3AL': 'Freightliner',
  // International
  '1HP': 'International',
  '2HP': 'International',
  '2HS': 'International',
  '2HT': 'International',
  '3HA': 'International',
  '3HC': 'International',
  '3HR': 'International',
  '3HS': 'International',
  // Hino
  JHA: 'Hino',
  JHB: 'Hino',
  JHD: 'Hino',
  JHF: 'Hino',
  JHH: 'Hino',
  JH6: 'Hino',
  '3HJ': 'Hino',
  '5PV': 'Hino',
  '7H4': 'Hino',
  // Hyundai (camiones y buses)
  KMC: 'Hyundai',
  KME: 'Hyundai',
  KMJ: 'Hyundai',
  '5NT': 'Hyundai',
  // Chevrolet
  J8B: 'Chevrolet',
  J8C: 'Chevrolet',
  '1GB': 'Chevrolet',
  '1GC': 'Chevrolet',
  '2GC': 'Chevrolet',
  '3GC': 'Chevrolet',
  '8GG': 'Chevrolet',
  '9BG': 'Chevrolet',
};

/**
 * Fabricante del VIN, o `null` si el VIN no es válido o su código no está
 * en la tabla. Normaliza antes de leer.
 */
export function fabricanteDesdeVin(vin: string): string | null {
  const normalizado = normalizarVin(vin);
  if (!VIN_REGEX.test(normalizado)) {
    return null;
  }
  return FABRICANTE_POR_CODIGO[normalizado.slice(0, 3)] ?? null;
}

/**
 * `true` si la marca escrita a mano nombra al fabricante: compara por
 * palabras, sin mayúsculas ni tildes («SCANIA», «Scania R450»).
 */
export function marcaCoincideConFabricante(marca: string, fabricante: string): boolean {
  const palabras = (texto: string) =>
    texto
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
  const objetivo = palabras(fabricante).join(' ');
  return objetivo !== '' && ` ${palabras(marca).join(' ')} `.includes(` ${objetivo} `);
}
