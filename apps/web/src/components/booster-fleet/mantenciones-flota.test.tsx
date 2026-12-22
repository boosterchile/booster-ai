import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CardMantencion, loQueFalta } from './mantenciones-flota.js';

const base: Parameters<typeof loQueFalta>[0] = {
  id: '11111111-1111-4111-8111-111111111111',
  vehiculo_id: '22222222-2222-4222-8222-222222222222',
  patente: 'AAAA11',
  tipo: 'preventiva',
  titulo: 'Aceite',
  programada_para: '2027-06-01',
  kilometraje_objetivo: null,
  horas_motor_objetivo: null,
  faltan_km: null,
  faltan_horas_motor: null,
  estado: 'proxima',
  realizada_en: null,
  notas: null,
};
const km = { kilometraje_objetivo: 100_000 };
const horas = { horas_motor_objetivo: 250 };

describe('lo que falta para una mantención', () => {
  it.each([
    [{}, null],
    [{ ...km, faltan_km: 1500 }, 'Faltan 1.500 km'],
    [{ ...km, faltan_km: 0 }, 'Llegó al kilometraje previsto'],
    [{ ...km, faltan_km: 1 }, 'Falta 1 km'],
    [{ ...horas, faltan_horas_motor: 0 }, 'Llegó a las horas de motor previstas'],
    [{ ...km, faltan_km: -300 }, 'Se pasó por 300 km'],
    [km, 'A los 100.000 km, sin lectura del camión'],
    [{ ...horas, faltan_horas_motor: 40.5 }, 'Faltan 40,5 h de motor'],
    [horas, 'A las 250 h de motor, sin lectura del camión'],
    [
      { ...km, ...horas, faltan_km: 800, faltan_horas_motor: -2 },
      'Faltan 800 km · Se pasó por 2,0 h de motor',
    ],
  ])('%j → %s', (extra, texto) => {
    expect(loQueFalta({ ...base, ...extra })).toBe(texto);
  });

  it('se ve en la tarjeta abierta y no en la realizada', () => {
    const props = { ocupado: false, onRealizar: vi.fn(), onCancelar: vi.fn() };
    const item = { ...base, ...km, faltan_km: 800 };
    const { rerender } = render(<CardMantencion item={item} {...props} />);
    expect(screen.getByText('Faltan 800 km')).toBeTruthy();
    rerender(
      <CardMantencion item={{ ...item, estado: 'realizada', faltan_km: null }} {...props} />,
    );
    expect(screen.queryByText(/km/)).toBeNull();
  });
});
