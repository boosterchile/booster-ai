import { describe, expect, it } from 'vitest';
import { formatoDecimal } from './formato-decimal.js';

describe('formatoDecimal', () => {
  it('texto con punto decimal → coma decimal', () => {
    expect(formatoDecimal('464.85', { max: 2 })).toBe('464,85');
  });

  it('miles con punto, también en cuatro cifras', () => {
    expect(formatoDecimal('1250.50', { max: 2 })).toBe('1.250,5');
  });

  it('decimales fijos', () => {
    expect(formatoDecimal(21.9, { min: 1, max: 1 })).toBe('21,9');
    expect(formatoDecimal(0, { min: 1, max: 1 })).toBe('0,0');
    expect(formatoDecimal(-20, { min: 1, max: 1 })).toBe('-20,0');
  });

  it('lo que no es un número → null', () => {
    expect(formatoDecimal('abc', { max: 2 })).toBeNull();
    expect(formatoDecimal('', { max: 2 })).toBeNull();
    expect(formatoDecimal(Number.NaN, { max: 2 })).toBeNull();
  });
});
