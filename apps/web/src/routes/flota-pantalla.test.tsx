import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

/**
 * `/app/flota` (`.specs/frente5-fusion-pantallas` §1): una pantalla con
 * vistas. El panel, los documentos y el mapa tienen sus propias pruebas
 * (`booster-fleet.test`, `cache-pantallas.test`, `flota.test`); aquí, qué
 * vistas tiene cada rol, cuál se muestra y a dónde enlazan.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

let me: MeOnboarded;
let busqueda: { vista?: string } = {};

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
    search,
    ...rest
  }: { children: ReactNode; to: string; search?: Record<string, string> }) => {
    const query = search && Object.keys(search).length > 0 ? `?${new URLSearchParams(search)}` : '';
    return (
      <a href={`${to}${query}`} {...rest}>
        {children}
      </a>
    );
  },
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
  useNavigate: () => vi.fn(),
  useSearch: () => busqueda,
}));
vi.mock('../components/booster-fleet/panel-flota.js', () => ({
  PanelFlota: ({
    vista,
    selector,
    children,
  }: { vista: string; selector?: ReactNode; children?: ReactNode }) => (
    <section data-testid="panel-flota" data-vista={vista}>
      {selector}
      {children}
    </section>
  ),
}));
vi.mock('./cumplimiento.js', () => ({
  PanelCumplimiento: () => <section data-testid="flota-documentos" />,
}));
vi.mock('../components/map/FleetMap.js', () => ({ FleetMap: () => <div /> }));
vi.mock('../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return { ...actual, api: { ...actual.api, get: vi.fn(async () => ({ fleet: [] })) } };
});

const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { FlotaRoute } = await import('./flota.js');
const { BoosterFleetRoute } = await import('./booster-fleet.js');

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

function montar(nodo: ReactNode = <FlotaRoute />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{nodo}</QueryClientProvider>);
}

const vistas = () =>
  within(screen.getByRole('navigation', { name: 'Vistas de Flota' }))
    .getAllByRole('link')
    .map((a) => `${a.textContent} → ${a.getAttribute('href')}`);

beforeEach(() => {
  me = makeMe();
  busqueda = {};
});

describe('/app/flota', () => {
  it('dueño: el panel con cuatro vistas, cada una con su dirección; entra por Combustible', () => {
    montar();
    expect(screen.getByTestId('panel-flota')).toHaveAttribute('data-vista', 'combustible');
    expect(vistas()).toEqual([
      'Combustible → /app/flota',
      'Documentos → /app/flota?vista=documentos',
      'Mantenciones → /app/flota?vista=mantenciones',
      'Mapa → /app/flota?vista=mapa',
    ]);
    expect(screen.getByTestId('flota-vista-combustible')).toHaveAttribute('aria-current', 'page');
  });

  it('Vehículos y Conductores se abren desde la pantalla; la lista de trayectos de la flota ya no existe', () => {
    montar();
    const listas = within(screen.getByTestId('flota-listas'));
    expect(listas.getByRole('link', { name: 'Ver camiones' })).toHaveAttribute(
      'href',
      '/app/vehiculos',
    );
    expect(listas.getByRole('link', { name: 'Ver conductores' })).toHaveAttribute(
      'href',
      '/app/conductores',
    );
    expect(listas.queryByRole('link', { name: 'Trayectos' })).not.toBeInTheDocument();
  });

  it('Documentos y Mapa van dentro del panel; Mantenciones es una vista del panel', () => {
    busqueda = { vista: 'documentos' };
    const uno = montar();
    expect(screen.getByTestId('panel-flota')).toHaveAttribute('data-vista', 'otra');
    expect(screen.getByTestId('flota-documentos')).toBeInTheDocument();
    uno.unmount();

    busqueda = { vista: 'mapa' };
    const dos = montar();
    expect(screen.getByTestId('flota-mapa')).toBeInTheDocument();
    dos.unmount();

    busqueda = { vista: 'mantenciones' };
    montar();
    expect(screen.getByTestId('panel-flota')).toHaveAttribute('data-vista', 'mantenciones');
  });

  it('despachador: sin panel; entra al mapa y tiene Documentos, lo que ya veía', () => {
    me = makeMe({ role: 'despachador' });
    montar();
    expect(screen.queryByTestId('panel-flota')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Flota' })).toBeInTheDocument();
    expect(vistas()).toEqual(['Mapa → /app/flota', 'Documentos → /app/flota?vista=documentos']);
    expect(screen.getByTestId('flota-mapa')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('flota-listas')).queryByRole('link', { name: 'Trayectos' }),
    ).not.toBeInTheDocument();
  });

  it('despachador que pide una vista del panel por dirección cae en el mapa, sin «Sin permisos»', () => {
    me = makeMe({ role: 'despachador' });
    busqueda = { vista: 'combustible' };
    montar();
    expect(screen.getByTestId('flota-mapa')).toBeInTheDocument();
    expect(screen.queryByTestId('panel-flota')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin permisos')).not.toBeInTheDocument();
  });

  it('una empresa que no es transportista ve el aviso, no «Sin permisos»', () => {
    me = makeMe({ transportista: false });
    montar();
    expect(screen.getByText(/no opera como transportista/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Vistas de Flota' })).not.toBeInTheDocument();
    expect(screen.queryByText('Sin permisos')).not.toBeInTheDocument();
  });
});

describe('/app/booster-fleet', () => {
  it('servicio completo: es la dirección anterior del panel y lleva a /app/flota', () => {
    montar(<BoosterFleetRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app/flota');
  });

  it('Booster Fleet solo, dueño: es su Inicio, con las vistas en esa misma dirección', () => {
    me = makeMe({ recibeOfertas: false });
    montar(<BoosterFleetRoute />);
    expect(screen.getByTestId('panel-flota')).toBeInTheDocument();
    expect(vistas()).toEqual([
      'Combustible → /app/booster-fleet',
      'Documentos → /app/booster-fleet?vista=documentos',
      'Mantenciones → /app/booster-fleet?vista=mantenciones',
      'Mapa → /app/booster-fleet?vista=mapa',
    ]);
  });

  it('Booster Fleet solo, despachador: no es su Inicio; va a /app/flota', () => {
    me = makeMe({ recibeOfertas: false, role: 'despachador' });
    montar(<BoosterFleetRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app/flota');
  });
});
