import { describe, expect, it } from 'vitest';
import { ApiError } from '../lib/api-client.js';
import { RespuestaInvalidaError } from '../lib/consultas-transportista.js';
import {
  REINTENTOS_RED_BADGES,
  contarSinConductor,
  reintentarBadge,
} from './use-badges-transporte.js';

describe('contarSinConductor', () => {
  it('no cuenta las canceladas por el generador: no se despachan', () => {
    expect(
      contarSinConductor([
        { driver: null, status: 'asignado' },
        { driver: null, status: 'cancelado' },
        { driver: { user_id: 'u' }, status: 'asignado' },
      ]),
    ).toBe(1);
  });
});

describe('reintentarBadge', () => {
  it('reintenta un corte de red hasta dos veces y después se rinde', () => {
    const red = new TypeError('Failed to fetch');
    expect(REINTENTOS_RED_BADGES).toBe(2);
    expect(reintentarBadge(0, red)).toBe(true);
    expect(reintentarBadge(1, red)).toBe(true);
    expect(reintentarBadge(2, red)).toBe(false);
  });

  it('reintenta el corte de red de Safari', () => {
    expect(reintentarBadge(0, new TypeError('Load failed'))).toBe(true);
  });

  it('no reintenta un error HTTP del API', () => {
    expect(reintentarBadge(0, new ApiError(500, 'internal_error', null))).toBe(false);
    expect(reintentarBadge(0, new ApiError(403, 'forbidden', null))).toBe(false);
  });

  it('no reintenta una respuesta inválida', () => {
    const error = new RespuestaInvalidaError('respuesta de ofertas inválida', {
      tipoPayload: 'null',
      ruta: '(raíz)',
      detalle: 'Expected object, received null',
    });
    expect(reintentarBadge(0, error)).toBe(false);
  });
});
