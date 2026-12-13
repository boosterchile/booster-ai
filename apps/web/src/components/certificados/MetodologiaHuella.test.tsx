import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/huella-fuente-unica`, criterios 1 y 2. La tarjeta «Cómo calculamos la
 * huella de carbono» toma sus factores y su ejemplo del motor
 * (`@booster-ai/carbon-calculator`), no de cifras escritas en la página.
 *
 * Referencias independientes de la implementación:
 *   - las cifras publicadas de GLEC v2.0 (2019), Tabla 32 para el diésel
 *     (2,67 + 0,57 = 3,24 kg CO₂e/L) y los factores vigentes del motor para
 *     gasolina, GNC y eléctrico, escritos aquí a mano;
 *   - un motor sustituido (`vi.doMock`) con otros factores: si la página
 *     usara cifras propias, no los seguiría.
 */

async function renderizar() {
  const { MetodologiaHuella } = await import('./MetodologiaHuella.js');
  return render(<MetodologiaHuella />);
}

function textoDe(testId: string): string {
  return (screen.getByTestId(testId).textContent ?? '').replace(/\s+/g, ' ').trim();
}

afterEach(() => {
  vi.doUnmock('@booster-ai/carbon-calculator');
  vi.resetModules();
});

describe('MetodologiaHuella', () => {
  it('muestra el factor del pozo a la rueda (WTW) de cada combustible, con su unidad', async () => {
    await renderizar();
    const factores = textoDe('metodologia-factores');
    expect(factores).toContain('Diésel: 3,24 kg CO₂e/L');
    expect(factores).toContain('GLEC v2.0 (2019), Tabla 32');
    expect(factores).toContain('Gasolina: 2,76 kg CO₂e/L');
    expect(factores).toContain('GNC: 2,41 kg CO₂e/m³');
    expect(factores).toContain('Eléctrico: 0,34 kg CO₂e/kWh');
  });

  it('no repite las cifras viejas ni atribuye los factores a la SEC', async () => {
    const { container } = await renderizar();
    const texto = container.textContent ?? '';
    for (const viejo of ['2,68', '2,32', '2,07', 'SEC']) {
      expect(texto).not.toContain(viejo);
    }
  });

  it('el ejemplo multiplica los litros por el factor WTW del diésel y lo desglosa', async () => {
    await renderizar();
    const ejemplo = textoDe('metodologia-ejemplo');
    expect(ejemplo).toContain('factor diésel = 2,67 kg CO₂e/L + 0,57 kg CO₂e/L = 3,24 kg CO₂e/L');
    expect(ejemplo).toContain('emisiones = 140 L × 3,24 kg CO₂e/L = 453,6 kg CO₂e');
  });

  it('sigue al motor: con otros factores, la página muestra los otros factores', async () => {
    vi.resetModules();
    vi.doMock('@booster-ai/carbon-calculator', async (importOriginal) => {
      const real = await importOriginal<typeof import('@booster-ai/carbon-calculator')>();
      return {
        ...real,
        obtenerFactorEmision: (c: Parameters<typeof real.obtenerFactorEmision>[0]) =>
          c === 'diesel'
            ? { ...real.obtenerFactorEmision(c), ttwKgco2e: 3, wttKgco2e: 1 }
            : real.obtenerFactorEmision(c),
        factorWtw: (c: Parameters<typeof real.factorWtw>[0]) =>
          c === 'diesel' ? 4 : real.factorWtw(c),
      };
    });
    await renderizar();
    expect(textoDe('metodologia-factores')).toContain('Diésel: 4,00 kg CO₂e/L.');
    // La cita de GLEC v2.0 es de 3,24: con otro factor la tarjeta no la imprime.
    expect(textoDe('metodologia-factores')).not.toContain('Tabla 32');
    expect(textoDe('metodologia-ejemplo')).toContain(
      'factor diésel = 3,00 kg CO₂e/L + 1,00 kg CO₂e/L = 4,00 kg CO₂e/L',
    );
    expect(textoDe('metodologia-ejemplo')).toContain(
      'emisiones = 140 L × 4,00 kg CO₂e/L = 560,0 kg CO₂e',
    );
  });
});
