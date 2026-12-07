import { describe, expect, it } from 'vitest';
import { DIAS_VENTANA, letraDe, ventanasDe } from '../../scripts/retrospectiva-combustible.js';

describe('retrospectiva de combustible: letras y ventanas', () => {
  it('nombra los camiones con letras, sin patente', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(letraDe)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
    ]);
  });

  it('arma ventanas de 30 días hacia atrás, pegadas una a otra', () => {
    const ahora = new Date('2026-12-07T12:00:00Z');
    const ventanas = ventanasDe(ahora, 3);
    expect(ventanas).toHaveLength(3);
    expect(ventanas[0]?.hasta).toEqual(ahora);
    for (const [i, v] of ventanas.entries()) {
      expect(v.hasta.getTime() - v.desde.getTime()).toBe(DIAS_VENTANA * 86_400_000);
      if (i > 0) {
        expect(v.hasta).toEqual(ventanas[i - 1]?.desde);
      }
    }
  });
});
