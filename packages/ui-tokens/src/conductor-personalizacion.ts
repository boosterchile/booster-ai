/**
 * Personalización de la pantalla de quien conduce (DESIGN.md §6 y 8.1;
 * rediseño, frente 9): tamaño de letra, color y contraste alto.
 *
 * Se aplica con atributos en `<html>` mientras una pantalla del conductor
 * está montada (`apps/web`, `usePreferenciasConductor`); el codegen de
 * `css.ts` emite un bloque por valor. Nada de esto toca las pantallas de
 * operador: sin los atributos, la aplicación se ve como siempre.
 *
 * - **Letra**: escala la raíz, así todo lo medido en `rem` crece junto.
 * - **Color**: el verde Booster es el valor por defecto (8.1). Elegir otro
 *   reemplaza la rampa `primary` por una de `conductorPresets`, ya verificada
 *   en `contrast.test.ts`. El «verde LED» no se ofrece: el verde es el Booster.
 * - **Contraste alto**: los grises de texto y de borde pasan a tonos oscuros,
 *   para leer con el sol de frente.
 */

import { type ColorRamp, type ConductorAccentKey, conductorPresets } from './accent-presets.js';
import { colors } from './colors.js';

export type LetraConductor = 'normal' | 'grande' | 'muy-grande';

/** Tamaño de la raíz por opción. `normal` no emite regla. */
export const letraConductor: Record<LetraConductor, string> = {
  normal: '100%',
  grande: '112.5%',
  'muy-grande': '125%',
};

export const LETRA_CONDUCTOR_KEYS = Object.keys(letraConductor) as LetraConductor[];
export const LETRA_CONDUCTOR_DEFAULT: LetraConductor = 'normal';

export const LETRA_CONDUCTOR_LABEL: Record<LetraConductor, string> = {
  normal: 'Normal',
  grande: 'Grande',
  'muy-grande': 'Muy grande',
};

/** `booster` = el verde de la marca, sin reemplazar nada. */
export type ColorConductor = 'booster' | Exclude<ConductorAccentKey, 'verde-led'>;

export const COLOR_CONDUCTOR_DEFAULT: ColorConductor = 'booster';

export const COLOR_CONDUCTOR_KEYS: ColorConductor[] = [
  'booster',
  'azul-led',
  'ambar-led',
  'naranjo-led',
  'rojo-led',
  'fluor',
  'negro',
];

export const COLOR_CONDUCTOR_LABEL: Record<ColorConductor, string> = {
  booster: 'Verde Booster',
  'azul-led': 'Azul',
  'ambar-led': 'Ámbar',
  'naranjo-led': 'Naranjo',
  'rojo-led': 'Rojo',
  fluor: 'Flúor',
  negro: 'Negro',
};

/** La rampa que pinta cada color: la de marca para `booster`, el preset para el resto. */
export function rampaDeColorConductor(color: ColorConductor): ColorRamp {
  return color === 'booster' ? colors.primary : conductorPresets[color];
}

/**
 * Contraste alto: a qué tono neutral pasa cada tono neutral. Solo se oscurecen
 * los que llevan texto secundario o bordes; el fondo de la pantalla pasa a
 * blanco para ganar diferencia con el texto.
 */
export const contrasteAltoNeutral: Partial<
  Record<keyof typeof colors.neutral, keyof typeof colors.neutral>
> = {
  50: 0,
  200: 500,
  300: 600,
  400: 700,
  500: 800,
  600: 900,
  700: 900,
};
