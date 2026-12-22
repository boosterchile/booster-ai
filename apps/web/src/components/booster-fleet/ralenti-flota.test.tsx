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

const { RalentiFlota, RalentiVehiculoFicha } = await import('./ralenti-flota.js');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';

const actividad: ActividadFlota = {
  desde: '2026-12-13T12:00:00.000Z',
  hasta: '2026-12-20T12:00:00.000Z',
  vehiculos: [
    {
      vehiculo_id: A,
      patente: 'AAAA11',
      ralenti: { horas: 1.1, detenciones: 1, mayor_minutos: 66, horas_motor: 10 },
      manejo: null,
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
    },
    {
      vehiculo_id: B,
      patente: 'BBBB22',
      ralenti: { horas: 8.2, detenciones: 50, mayor_minutos: 34, horas_motor: 50.3 },
      manejo: null,
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
    },
    {
      vehiculo_id: C,
      patente: 'CCCC33',
      ralenti: { horas: 0, detenciones: 0, mayor_minutos: 0, horas_motor: 0 },
      manejo: null,
      manejo_por_conductor: [],
      temperatura_motor: null,
      adblue: null,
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

describe('RalentiFlota', () => {
  it('ordena de mayor a menor y deja fuera al camión sin lectura', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    const { container } = montar(<RalentiFlota />);
    const filas = within(await screen.findByTestId('ralenti-flota')).getAllByRole('listitem');
    expect(filas.map((f) => f.textContent)).toEqual([
      'BBBB228,2 h en 50 detenciones · 16 % del tiempo de motor',
      'AAAA111,1 h en 1 detención · 11 % del tiempo de motor',
      'CCCC33Sin ralentí largo',
    ]);
    expect((await axe(container)).violations).toEqual([]);
  });

  it('sin ninguna lectura el bloque no existe', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      ...actividad,
      vehiculos: [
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
    });
    montar(<RalentiFlota />);
    await respondio();
    expect(screen.queryByTestId('ralenti-flota')).toBeNull();
  });

  it('si falla la lectura, lo dice', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('500'));
    montar(<RalentiFlota />);
    expect(await screen.findByText(/No se pudo leer el ralentí/)).toBeTruthy();
  });
});

describe('una relectura que falla', () => {
  it('conserva las cifras que ya se ven', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue(actividad);
    montar(<RalentiFlota />);
    await screen.findByText('8,2 h');
    get.mockRejectedValue(new Error('500'));
    await cliente.invalidateQueries();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(cliente.getQueryCache().getAll()[0]?.state.status).toBe('error');
    expect(screen.getByText('8,2 h')).toBeTruthy();
    expect(screen.queryByText(/No se pudo leer/)).toBeNull();
  });
});

describe('RalentiVehiculoFicha', () => {
  it('muestra las cifras del camión', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    montar(<RalentiVehiculoFicha vehiculoId={B} />);
    const texto = (await screen.findByTestId('ralenti-vehiculo')).textContent;
    expect(texto).toContain('Tiempo en ralentí8,2 h');
    expect(texto).toContain('Detenciones50');
    expect(texto).toContain('La más larga34 min');
    expect(texto).toContain('Parte del tiempo de motor16 %');
  });

  it('un camión sin lectura no muestra el bloque', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(actividad);
    montar(<RalentiVehiculoFicha vehiculoId={D} />);
    await respondio();
    expect(screen.queryByTestId('ralenti-vehiculo')).toBeNull();
  });
});
