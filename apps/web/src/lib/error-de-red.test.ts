import { describe, expect, it } from 'vitest';
import { esErrorDeRed } from './error-de-red.js';

describe('esErrorDeRed', () => {
  it.each([
    ['Chrome', new TypeError('Failed to fetch')],
    ['Safari', new TypeError('Load failed')],
    ['Firefox', new TypeError('NetworkError when attempting to fetch resource.')],
  ])('reconoce el corte de red de %s', (_navegador, error) => {
    expect(esErrorDeRed(error)).toBe(true);
  });

  it('reconoce una petición cancelada (AbortError como DOMException y como Error)', () => {
    expect(esErrorDeRed(new DOMException('The user aborted a request.', 'AbortError'))).toBe(true);
    const abort = new Error('signal is aborted without reason');
    abort.name = 'AbortError';
    expect(esErrorDeRed(abort)).toBe(true);
  });

  it('un TypeError de código (no de red) no cuenta', () => {
    expect(esErrorDeRed(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(
      false,
    );
    expect(esErrorDeRed(new TypeError('Failed to fetch dynamically imported module: /a.js'))).toBe(
      false,
    );
  });

  it('un error con el mismo mensaje pero de otro tipo no cuenta', () => {
    expect(esErrorDeRed(new Error('Failed to fetch'))).toBe(false);
  });

  it('un error HTTP o de validación no cuenta', () => {
    const http = Object.assign(new Error('API error 500'), { name: 'ApiError', status: 500 });
    const validacion = new Error('respuesta de ofertas inválida');
    validacion.name = 'RespuestaInvalidaError';
    expect(esErrorDeRed(http)).toBe(false);
    expect(esErrorDeRed(validacion)).toBe(false);
  });

  it('algo que no es un Error no cuenta', () => {
    expect(esErrorDeRed('Failed to fetch')).toBe(false);
    expect(esErrorDeRed({ name: 'TypeError', message: 'Failed to fetch' })).toBe(false);
    expect(esErrorDeRed(null)).toBe(false);
  });
});
