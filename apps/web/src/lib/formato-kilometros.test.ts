import { describe, expect, it } from 'vitest';
import { formatoKilometros } from './formato-kilometros.js';

describe('formatoKilometros', () => {
  it('escribe los miles con punto y sin decimales', () => {
    expect(formatoKilometros(1188)).toBe('1.188 km');
    expect(formatoKilometros(310)).toBe('310 km');
    expect(formatoKilometros(0)).toBe('0 km');
  });

  it('redondea al entero', () => {
    expect(formatoKilometros(144.55)).toBe('145 km');
    expect(formatoKilometros(12345.4)).toBe('12.345 km');
  });
});
