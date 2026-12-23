import type { ActividadFlota } from '@booster-ai/shared-schemas';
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

const { ManejoFlota, ManejoVehiculoFicha } = await import('./manejo-flota.js');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';

const cero = {
  aceleraciones_bruscas: 0,
  frenados_bruscos: 0,
  curvas_bruscas: 0,
  excesos_velocidad: 0,
};

const actividad: ActividadFlota = {
  desde: '2026-12-13T12:00:00.000Z',
  hasta: '2026-12-20T12:00:00.000Z',
  vehiculos: [
    {
      vehiculo_id: A,
      patente: 'AAAA11',
      ralenti: null,
      manejo: { ...cero, km: 20, frenados_bruscos: 1, eventos_100_km: null },
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
    },
    {
      vehiculo_id: B,
      patente: 'BBBB22',
      ralenti: null,
      manejo: { ...cero, km: 900, excesos_velocidad: 1, curvas_bruscas: 8, eventos_100_km: 1 },
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
    },
    {
      vehiculo_id: C,
      patente: 'CCCC33',
      temperatura_motor: null,
      adblue: null,
      ralenti: null,
      manejo: {
        km: 1695,
        aceleraciones_bruscas: 35,
        frenados_bruscos: 41,
        curvas_bruscas: 19,
        excesos_velocidad: 180,
        eventos_100_km: 16.2,
      },
      manejo_por_conductor: [
        {
          ...cero,
          conductor_id: D,
          nombre: 'Ana Rojas',
          km: 200,
          excesos_velocidad: 4,
          eventos_100_km: 2,
        },
      ],
    },
    {
      vehiculo_id: D,
      patente: 'DDDD44',
      ralenti: null,
      manejo: null,
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
    },
  ],
};

let cliente: QueryClient;

function montar(ui: ReactNode) {
  cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cliente}>{ui}</QueryClientProvider>);
}

/** Espera la respuesta: mientras carga, el bloque tampoco existe. */
async function respondio() {
  await waitFor(() =>
    expect(
      cliente
        .getQueryCache()
        .getAll()
        .map((q) => q.state.status),
    ).toEqual(['success']),
  );
}

afterEach(() => vi.restoreAllMocks());

describe('ManejoFlota', () => {
  it('ordena por eventos cada 100 km, con los de pocos kilómetros al final', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    const { container } = montar(<ManejoFlota />);
    const filas = within(await screen.findByTestId('manejo-flota')).getAllByRole('listitem');
    expect(filas.map((f) => f.textContent)).toEqual([
      'CCCC3316,2 cada 100 km · 180 excesos y 95 maniobras bruscas',
      'BBBB221,0 cada 100 km · 1 exceso y 8 maniobras bruscas',
      'AAAA11menos de 50 km · 0 excesos y 1 maniobra brusca',
    ]);
    expect((await axe(container)).violations).toEqual([]);
  });

  it('si ningún camión se movió, el bloque no existe', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      ...actividad,
      vehiculos: actividad.vehiculos.filter((v) => v.manejo === null),
    });
    montar(<ManejoFlota />);
    await respondio();
    expect(screen.queryByTestId('manejo-flota')).toBeNull();
  });

  it('si falla la lectura, lo dice', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('500'));
    montar(<ManejoFlota />);
    expect(await screen.findByText(/No se pudo leer el manejo/)).toBeTruthy();
  });
});

describe('ManejoVehiculoFicha', () => {
  it('muestra el desglose y el conductor del viaje asignado', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    const { container } = montar(<ManejoVehiculoFicha vehiculoId={C} />);
    const texto = (await screen.findByTestId('manejo-vehiculo')).textContent;
    expect(texto).toContain('Eventos cada 100 km16,2');
    expect(texto).toContain('Kilómetros1.695 km');
    expect(texto).toContain('Excesos de velocidad180');
    expect(texto).toContain('Frenados bruscos41');
    expect(texto).toContain('Ana Rojas2,0 cada 100 km · 4 excesos y 0 maniobras bruscas');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('sin viaje asignado no habla de conductores', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    montar(<ManejoVehiculoFicha vehiculoId={B} />);
    await screen.findByTestId('manejo-vehiculo');
    expect(screen.queryByText(/Por conductor/)).toBeNull();
  });

  it('un camión que no se movió no muestra el bloque', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    montar(<ManejoVehiculoFicha vehiculoId={D} />);
    await respondio();
    expect(screen.queryByTestId('manejo-vehiculo')).toBeNull();
  });
});
