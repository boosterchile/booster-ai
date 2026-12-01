import { describe, expect, it } from 'vitest';
import { eventosParaGenerador, precioAcordadoParaGenerador } from './precio-para-generador.js';

describe('lo que el generador ve del precio (ADR-095 §3: nunca lo que recibe el transportista)', () => {
  it('con tasa congelada, el precio acordado que ve es el precio del viaje', () => {
    expect(
      precioAcordadoParaGenerador({
        comisionPctAplicada: '5.00',
        precioViajeClp: 100_000,
        acordadoConTransportistaClp: 95_000,
      }),
    ).toBe(100_000);
  });

  it('sin tasa congelada el precio publicado ya era el del transportista: pasa sin cambio', () => {
    expect(
      precioAcordadoParaGenerador({
        comisionPctAplicada: null,
        precioViajeClp: 250_000,
        acordadoConTransportistaClp: 250_000,
      }),
    ).toBe(250_000);
  });

  it('con tasa congelada y sin precio del viaje no entrega el neto: lanza', () => {
    expect(() =>
      precioAcordadoParaGenerador({
        comisionPctAplicada: '5.00',
        precioViajeClp: null,
        acordadoConTransportistaClp: 95_000,
      }),
    ).toThrow(/sin precio del viaje/);
  });

  it('los eventos de una carga con tasa congelada salen sin el monto del transportista', () => {
    const eventos = [
      { id: 'e1', event_type: 'postulacion_recibida', payload: { offer_id: 'o1' } },
      {
        id: 'e2',
        event_type: 'asignacion_creada',
        payload: { assignment_id: 'a1', empresa_id: 'emp', agreed_price_clp: 95_000 },
      },
      { id: 'e3', event_type: 'matching_iniciado', payload: null },
    ];
    const vistos = eventosParaGenerador(eventos, '5.00');
    expect(JSON.stringify(vistos)).not.toContain('95000');
    expect(vistos[1]).toEqual({
      id: 'e2',
      event_type: 'asignacion_creada',
      payload: { assignment_id: 'a1', empresa_id: 'emp' },
    });
    expect(vistos[0]).toBe(eventos[0]);
    expect(vistos[2]).toBe(eventos[2]);
  });

  it('sin tasa congelada los eventos pasan como están', () => {
    const eventos = [{ event_type: 'asignacion_creada', payload: { agreed_price_clp: 250_000 } }];
    expect(eventosParaGenerador(eventos, null)).toBe(eventos);
  });
});
