import { describe, expect, it } from 'vitest';
import {
  TIPOS_PENDIENTE_PANEL,
  lapsoEnPalabras,
  pendientePanelSchema,
  pendientesPanelSchema,
} from './pendientes-panel.js';

const HORA = 3_600_000;
const DIA = 24 * HORA;

describe('lapsoEnPalabras', () => {
  it('días enteros hacia abajo, con singular', () => {
    expect(lapsoEnPalabras(DIA)).toBe('1 día');
    expect(lapsoEnPalabras(2 * DIA - 1)).toBe('1 día');
    expect(lapsoEnPalabras(89 * DIA + 5 * HORA)).toBe('89 días');
  });

  it('bajo un día, horas; bajo una hora, «menos de una hora»', () => {
    expect(lapsoEnPalabras(HORA)).toBe('1 hora');
    expect(lapsoEnPalabras(23 * HORA + 59 * 60_000)).toBe('23 horas');
    expect(lapsoEnPalabras(59 * 60_000)).toBe('menos de una hora');
    expect(lapsoEnPalabras(0)).toBe('menos de una hora');
  });

  it('un lapso negativo (relojes desfasados) no da un número negativo', () => {
    expect(lapsoEnPalabras(-5 * DIA)).toBe('menos de una hora');
  });
});

describe('pendientesPanelSchema', () => {
  const entrada = {
    tipo: 'solicitudes_acceso',
    cantidad: 2,
    desde: '2026-12-01T12:00:00.000Z',
    vence_en: null,
    origen_proximo: null,
  };

  it('acepta una entrada por tipo', () => {
    const leido = pendientesPanelSchema.parse({
      calculado_en: '2026-12-07T12:00:00.000Z',
      pendientes: TIPOS_PENDIENTE_PANEL.map((tipo) => ({ ...entrada, tipo })),
    });
    expect(leido.pendientes).toHaveLength(7);
  });

  it('rechaza un tipo desconocido, una cantidad negativa y un origen fuera del conjunto', () => {
    expect(pendientePanelSchema.safeParse({ ...entrada, tipo: 'otro' }).success).toBe(false);
    expect(pendientePanelSchema.safeParse({ ...entrada, cantidad: -1 }).success).toBe(false);
    expect(pendientePanelSchema.safeParse({ ...entrada, origen_proximo: 'sms' }).success).toBe(
      false,
    );
  });
});
