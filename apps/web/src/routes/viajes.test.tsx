import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

/**
 * `/app/viajes` (`.specs/frente5-fusion-pantallas` §3): una pantalla con las
 * vistas Hoy, Próximos, Entregados y Pagos. Las listas tienen sus propias
 * pruebas (`servicios.test`, `liquidaciones.test`); aquí, qué vistas hay,
 * cuál se muestra y la vista de entregados.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

let me: MeOnboarded;
let busqueda: { vista?: string } = {};
let rutasActivadas = false;

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: unknown) => ReactNode }) =>
    children({ kind: 'onboarded', me }),
}));
vi.mock('../components/Layout.js', () => ({
  Layout: ({ children, title }: { children: ReactNode; title?: string }) => (
    <main data-testid="layout" data-title={title}>
      {children}
    </main>
  ),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    search,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
  }) => {
    const ruta = params
      ? Object.entries(params).reduce((u, [k, v]) => u.replace(`$${k}`, v), to)
      : to;
    const query = search && Object.keys(search).length > 0 ? `?${new URLSearchParams(search)}` : '';
    return (
      <a href={`${ruta}${query}`} {...rest}>
        {children}
      </a>
    );
  },
  Navigate: () => null,
  useSearch: () => busqueda,
}));
vi.mock('../hooks/use-feature-flags.js', () => ({
  useFeatureFlags: () => ({ flags: { rutas_api_activada: rutasActivadas }, isLoading: false }),
}));
vi.mock('./liquidaciones.js', () => ({
  PanelLiquidaciones: () => <section data-testid="panel-liquidaciones" />,
}));

const apiGetSpy = vi.fn();
vi.mock('../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return { ...actual, api: { ...actual.api, get: (...a: unknown[]) => apiGetSpy(...a) } };
});

const { ViajesRoute } = await import('./viajes.js');

function makeMe(
  over: { role?: string; transportista?: boolean; recibeOfertas?: boolean } = {},
): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u1', email: 'jefa@x.cl', full_name: 'Jefa', rut: '11111111-1' },
    memberships: [],
    active_membership: {
      id: 'm1',
      role: over.role ?? 'dueno',
      status: 'activa',
      empresa: {
        id: 'e1',
        legal_name: 'Transportes X',
        is_transportista: over.transportista ?? true,
        is_generador_carga: false,
        recibe_ofertas_carga: over.recibeOfertas ?? true,
        status: 'activa',
      },
    },
  } as unknown as MeOnboarded;
}

function viaje(id: string, over: Record<string, unknown> = {}, trip: Record<string, unknown> = {}) {
  return {
    id,
    status: 'asignado',
    accepted_at: '2026-11-29T10:00:00Z',
    picked_up_at: null,
    agreed_price_clp: 500000,
    driver: { user_id: 'd1', full_name: 'Rosa Tapia' },
    vehicle: { id: 'v1', plate: 'KZBB26' },
    ...over,
    trip: {
      id: `t-${id}`,
      tracking_code: `BOO-${id}`,
      status: 'asignado',
      origen_alta: 'marketplace',
      origin: { address_raw: 'Coquimbo', region_code: 'IV' },
      destination: { address_raw: 'La Serena', region_code: 'IV' },
      cargo_type: 'carga_seca',
      cargo_weight_kg: 1000,
      pickup_window_start: null,
      pickup_window_end: null,
      ...trip,
    },
  };
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ViajesRoute />
    </QueryClientProvider>,
  );
}

const vistas = () =>
  within(screen.getByRole('navigation', { name: 'Vistas de Viajes' }))
    .getAllByRole('link')
    .map((a) => a.textContent);

beforeEach(() => {
  apiGetSpy.mockReset();
  apiGetSpy.mockResolvedValue({ assignments: [] });
  me = makeMe();
  busqueda = {};
  rutasActivadas = false;
});

describe('/app/viajes', () => {
  it('servicio completo, dueño: Hoy, Próximos, Entregados y Pagos', async () => {
    montar();
    expect(await screen.findByRole('heading', { level: 1, name: 'Viajes' })).toBeInTheDocument();
    expect(vistas()).toEqual(['Hoy', 'Próximos', 'Entregados', 'Pagos']);
    expect(screen.getByTestId('viajes-vista-hoy')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('viajes-nuevo-propio')).toHaveAttribute(
      'href',
      '/app/viajes-propios/nuevo',
    );
  });

  it('Booster Fleet solo no tiene la vista Pagos, que es de Booster Spot', () => {
    me = makeMe({ recibeOfertas: false });
    montar();
    expect(vistas()).toEqual(['Hoy', 'Próximos', 'Entregados']);
    expect(screen.getByText('Tus viajes propios, en una sola lista.')).toBeInTheDocument();
  });

  it('el despachador no ve Pagos; pedirla por dirección cae en Hoy, sin «Sin permisos»', () => {
    me = makeMe({ role: 'despachador' });
    busqueda = { vista: 'pagos' };
    montar();
    expect(vistas()).toEqual(['Hoy', 'Próximos', 'Entregados']);
    expect(screen.getByTestId('viajes-vista-hoy')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByTestId('panel-liquidaciones')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin permisos')).not.toBeInTheDocument();
  });

  it('cada vista tiene su dirección y la pestaña cuenta sus viajes', async () => {
    const manana = new Date(Date.now() + 3 * 86_400_000).toISOString();
    apiGetSpy.mockResolvedValue({
      assignments: [
        viaje('A'),
        viaje('B', { status: 'recogido' }),
        viaje('C', {}, { pickup_window_start: manana }),
      ],
    });
    montar();
    expect(await screen.findByText('BOO-A')).toBeInTheDocument();
    expect(screen.getByText('BOO-B')).toBeInTheDocument();
    expect(screen.queryByText('BOO-C')).not.toBeInTheDocument();
    expect(vistas()).toEqual(['Hoy · 2', 'Próximos · 1', 'Entregados', 'Pagos']);
    expect(screen.getByTestId('viajes-vista-hoy')).toHaveAttribute('href', '/app/viajes');
    expect(screen.getByTestId('viajes-vista-proximos')).toHaveAttribute(
      'href',
      '/app/viajes?vista=proximos',
    );
    expect(screen.getByTestId('viajes-vista-pagos')).toHaveAttribute(
      'href',
      '/app/viajes?vista=pagos',
    );
  });

  it('Próximos muestra solo lo que se retira después de hoy', async () => {
    busqueda = { vista: 'proximos' };
    const manana = new Date(Date.now() + 3 * 86_400_000).toISOString();
    apiGetSpy.mockResolvedValue({
      assignments: [viaje('A'), viaje('C', {}, { pickup_window_start: manana })],
    });
    montar();
    expect(await screen.findByText('BOO-C')).toBeInTheDocument();
    expect(screen.queryByText('BOO-A')).not.toBeInTheDocument();
  });

  it('Entregados pide los entregados y muestra cada uno con su origen y su huella con sello', async () => {
    busqueda = { vista: 'entregados' };
    apiGetSpy.mockImplementation(async (path: string) =>
      path.includes('estado=entregados')
        ? {
            assignments: [
              viaje(
                'E1',
                {
                  status: 'entregado',
                  delivered_at: '2026-11-19T18:30:00Z',
                  huella: { kg_co2e: '312.600', presentacion: 'primario' },
                },
                { origen_alta: 'propio_transportista' },
              ),
              viaje('E2', { status: 'entregado', delivered_at: null, huella: null }),
            ],
          }
        : { assignments: [] },
    );
    montar();
    const uno = await screen.findByTestId('entregado-E1');
    expect(apiGetSpy).toHaveBeenCalledWith('/assignments?estado=entregados', expect.anything());
    expect(within(uno).getByTestId('origen-viaje')).toHaveTextContent('Viaje propio');
    expect(uno).toHaveTextContent(/312,6\s*kg/);
    expect(uno).toHaveTextContent('Medido');
    expect(within(uno).getByRole('link', { name: /Ver resultado/ })).toHaveAttribute(
      'href',
      '/app/asignaciones/E1',
    );
    const dos = screen.getByTestId('entregado-E2');
    expect(within(dos).getByTestId('origen-viaje')).toHaveTextContent('Booster Spot');
    expect(dos).toHaveTextContent('Sin huella calculada');
  });

  it('Pagos muestra las liquidaciones y el enlace a Cobra hoy, sin pestaña propia', () => {
    busqueda = { vista: 'pagos' };
    montar();
    expect(screen.getByTestId('panel-liquidaciones')).toBeInTheDocument();
    expect(screen.getByTestId('viajes-cobra-hoy')).toHaveAttribute(
      'href',
      '/app/cobra-hoy/historial',
    );
    expect(vistas()).not.toContain('Cobra hoy');
  });

  it('Rutas es una acción de la pantalla, solo con la bandera encendida', () => {
    montar();
    expect(screen.queryByTestId('viajes-rutas')).not.toBeInTheDocument();
  });

  it('con la bandera de rutas, «Juntar en una ruta» lleva a Rutas', () => {
    rutasActivadas = true;
    montar();
    expect(screen.getByTestId('viajes-rutas')).toHaveAttribute('href', '/app/rutas');
  });

  it('una empresa que no es transportista ve el aviso y no pide viajes', () => {
    me = makeMe({ transportista: false });
    montar();
    expect(screen.getByText(/no opera como transportista/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Vistas de Viajes' })).not.toBeInTheDocument();
    expect(apiGetSpy).not.toHaveBeenCalled();
  });
});
