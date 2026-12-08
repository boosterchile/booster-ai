import { describe, expect, it } from 'vitest';
import { colors } from './colors.js';
import {
  COLOR_CONDUCTOR_DEFAULT,
  COLOR_CONDUCTOR_KEYS,
  COLOR_CONDUCTOR_LABEL,
  LETRA_CONDUCTOR_KEYS,
  contrasteAltoNeutral,
  letraConductor,
  rampaDeColorConductor,
} from './conductor-personalizacion.js';
import { WCAG_AA_TEXT, ratio2 } from './contrast.js';
import { renderThemeCss } from './css.js';

const BLANCO = '#FFFFFF';

/**
 * Las pantallas del conductor pintan con la rampa `primary`. Al elegir otro
 * color, estas son las combinaciones que quedan en pantalla: tienen que
 * leerse con cualquiera de los colores ofrecidos.
 */
describe('color del conductor — contraste de lo que la pantalla pinta', () => {
  for (const key of COLOR_CONDUCTOR_KEYS) {
    const rampa = rampaDeColorConductor(key);
    describe(COLOR_CONDUCTOR_LABEL[key], () => {
      it('botón principal: blanco sobre 600 y sobre 700 (al pasar el dedo)', () => {
        expect(ratio2(BLANCO, rampa[600])).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
        expect(ratio2(BLANCO, rampa[700])).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
      });
      it('bloque del viaje: blanco, 50 y 100 sobre 800', () => {
        for (const texto of [BLANCO, rampa[50], rampa[100]]) {
          expect(ratio2(texto, rampa[800])).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
        }
      });
      it('texto de color: 700, 800 y 900 sobre blanco y sobre el tinte 50', () => {
        for (const texto of [rampa[700], rampa[800], rampa[900]]) {
          expect(ratio2(texto, BLANCO)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
          expect(ratio2(texto, rampa[50])).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
        }
      });
    });
  }

  it('el valor por defecto es el verde de la marca y no se ofrece un segundo verde', () => {
    expect(COLOR_CONDUCTOR_DEFAULT).toBe('booster');
    expect(rampaDeColorConductor('booster')).toBe(colors.primary);
    expect(COLOR_CONDUCTOR_KEYS).not.toContain('verde-led');
    expect(COLOR_CONDUCTOR_KEYS).toHaveLength(7);
  });
});

describe('contraste alto — los grises se oscurecen', () => {
  it('cada tono reemplazado contrasta más con el blanco que el original', () => {
    for (const [de, a] of Object.entries(contrasteAltoNeutral)) {
      const original = colors.neutral[Number(de) as keyof typeof colors.neutral];
      const nuevo = colors.neutral[a];
      if (Number(de) === 50) {
        // El fondo pasa a blanco.
        expect(nuevo).toBe(BLANCO);
        continue;
      }
      expect(ratio2(nuevo, BLANCO)).toBeGreaterThan(ratio2(original, BLANCO));
    }
  });

  it('el texto secundario (500 y 600) queda en AAA sobre blanco', () => {
    for (const de of [500, 600] as const) {
      const a = contrasteAltoNeutral[de];
      expect(a).toBeDefined();
      if (a !== undefined) {
        expect(ratio2(colors.neutral[a], BLANCO)).toBeGreaterThanOrEqual(7);
      }
    }
  });
});

describe('theme.css — bloques de la personalización del conductor', () => {
  const css = renderThemeCss();

  it('emite un tamaño de raíz por letra que no es la normal', () => {
    expect(LETRA_CONDUCTOR_KEYS).toEqual(['normal', 'grande', 'muy-grande']);
    expect(css).toContain(`html[data-letra-conductor='grande'] {\n  font-size: 112.5%;`);
    expect(css).toContain(
      `html[data-letra-conductor='muy-grande'] {\n  font-size: ${letraConductor['muy-grande']};`,
    );
    expect(css).not.toContain("data-letra-conductor='normal'");
  });

  it('cada color reemplaza la rampa primaria completa; el verde Booster no emite nada', () => {
    expect(css).not.toContain("data-color-conductor='booster'");
    for (const key of COLOR_CONDUCTOR_KEYS) {
      if (key === 'booster') {
        continue;
      }
      const rampa = rampaDeColorConductor(key);
      expect(css).toContain(`html[data-color-conductor='${key}'] {`);
      expect(css).toContain(`  --color-primary-600: ${rampa[600]};`);
    }
    expect(css).toContain(`  --color-primary-950: ${rampaDeColorConductor('negro')[900]};`);
  });

  it('el contraste alto reemplaza los neutrales de texto y borde', () => {
    expect(css).toContain("html[data-contraste-conductor='alto'] {");
    expect(css).toContain(`  --color-neutral-500: ${colors.neutral[800]};`);
    expect(css).toContain(`  --color-neutral-50: ${colors.neutral[0]};`);
  });
});
