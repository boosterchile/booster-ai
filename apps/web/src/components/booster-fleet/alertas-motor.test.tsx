import type { ActividadVehiculo } from '@booster-ai/shared-schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { api } from '../../lib/api-client.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    ...props
  }: { children: ReactNode; to: string; params: { id: string } }) => (
    <a href={to.replace('$id', params.id)} {...props}>
      {children}
    </a>
  ),
}));

const { AlertasMotorFicha, AlertasMotorFlota } = await import('./alertas-motor.js');

const camion = (n: number, extra: Partial<ActividadVehiculo> = {}): ActividadVehiculo => ({
  vehiculo_id: `${n}1111111-1111-4111-8111-111111111111`,
  patente: `AAAA${n}${n}`,
  ralenti: null,
  manejo: null,
  manejo_por_conductor: [],
  temperatura_motor: null,
  adblue: null,
  ...extra,
});
const LEIDA = { actual_c: 88.5, leido_en: '2026-12-20T11:00:00.000Z' };
const FRIO = { episodios: 0, maxima_c: null, ultimo_en: null, ...LEIDA };
const CALIENTE = {
  episodios: 2,
  maxima_c: 109.5,
  ultimo_en: '2026-12-19T15:30:00.000Z',
  ...LEIDA,
};
const LLENO = { pct: 51, leido_en: '2026-12-20T12:00:00.000Z', bajo: false };
const VACIO = { pct: 14, leido_en: '2026-12-20T12:00:00.000Z', bajo: true };

let cliente: QueryClient;
function montar(ui: ReactNode, vehiculos: ActividadVehiculo[] | Error) {
  const get = vi.spyOn(api, 'get');
  if (vehiculos instanceof Error) {
    get.mockRejectedValue(vehiculos);
  } else {
    get.mockResolvedValue({
      desde: '2026-12-13T12:00:00.000Z',
      hasta: '2026-12-20T12:00:00.000Z',
      vehiculos,
    });
  }
  cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cliente}>{ui}</QueryClientProvider>);
}
const respondio = () =>
  waitFor(() =>
    expect(
      cliente
        .getQueryCache()
        .getAll()
        .map((q) => q.state.status),
    ).toEqual(['success']),
  );

afterEach(() => vi.restoreAllMocks());

describe('AlertasMotorFlota', () => {
  it('muestra solo los camiones con alerta, con qué pasó y cuándo en hora de Chile', async () => {
    const { container } = montar(<AlertasMotorFlota />, [
      camion(1, { temperatura_motor: CALIENTE, adblue: VACIO }),
      camion(2, { temperatura_motor: FRIO, adblue: LLENO }),
      camion(3),
    ]);
    const bloque = await screen.findByTestId('alertas-motor-flota');
    expect(within(bloque).getAllByRole('link')).toHaveLength(1);
    expect(within(bloque).getByRole('link', { name: 'Ver el detalle de AAAA11' })).toBeTruthy();
    expect(within(bloque).getByText(/Hasta 109,5 °C, 2 veces\. Última: .*12:30/)).toBeTruthy();
    expect(within(bloque).getByText(/^14 %, leído el/)).toBeTruthy();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('sin alertas dice cuántos camiones envían las lecturas', async () => {
    montar(<AlertasMotorFlota />, [
      camion(1, { temperatura_motor: FRIO }),
      camion(2, { adblue: LLENO }),
      camion(3),
    ]);
    expect(
      await screen.findByText('Sin alertas en 2 camiones que envían estas lecturas.'),
    ).toBeTruthy();
  });

  it('si ningún camión las envía, el bloque no existe', async () => {
    montar(<AlertasMotorFlota />, [camion(1)]);
    await respondio();
    expect(screen.queryByTestId('alertas-motor-flota')).toBeNull();
  });

  it('un error se dice, no se calla', async () => {
    montar(<AlertasMotorFlota />, new Error('x'));
    expect(await screen.findByText(/No se pudo leer la temperatura ni el AdBlue/)).toBeTruthy();
  });

  it('un api anterior, que no manda estos campos, no rompe la pantalla', async () => {
    const { temperatura_motor: _t, adblue: _a, ...viejo } = camion(1);
    montar(<AlertasMotorFlota />, [viejo as ActividadVehiculo]);
    await respondio();
    expect(screen.queryByTestId('alertas-motor-flota')).toBeNull();
  });
});

describe('AlertasMotorFicha', () => {
  it('muestra las lecturas del camión y sus alertas', async () => {
    const c = camion(1, { temperatura_motor: CALIENTE, adblue: LLENO });
    montar(<AlertasMotorFicha vehiculoId={c.vehiculo_id} />, [c, camion(2, { adblue: VACIO })]);
    const bloque = await screen.findByTestId('alertas-motor-vehiculo');
    expect(within(bloque).getByText('Motor caliente')).toBeTruthy();
    expect(within(bloque).queryByText('AdBlue bajo')).toBeNull();
    expect(within(bloque).getByText('109,5 °C')).toBeTruthy();
    expect(within(bloque).getByText('51 %')).toBeTruthy();
  });

  it('sin alertas muestra igual la última temperatura, para compararla con el tablero', async () => {
    const c = camion(1, { temperatura_motor: FRIO });
    montar(<AlertasMotorFicha vehiculoId={c.vehiculo_id} />, [c]);
    const bloque = await screen.findByTestId('alertas-motor-vehiculo');
    expect(within(bloque).getByText('88,5 °C')).toBeTruthy();
    expect(within(bloque).getByText(/8:00/)).toBeTruthy();
    expect(within(bloque).getByText('Veces sobre 105 °C por 5 minutos o más')).toBeTruthy();
  });

  it('sin esas lecturas no existe', async () => {
    const c = camion(1);
    montar(<AlertasMotorFicha vehiculoId={c.vehiculo_id} />, [c]);
    await respondio();
    expect(screen.queryByTestId('alertas-motor-vehiculo')).toBeNull();
  });
});
