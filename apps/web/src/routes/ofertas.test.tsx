import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

// Layout (usado por OfertasRoute) internamente usa TanStack Query.
function renderWithQueryClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Ctx = { kind: 'onboarded'; me: MeOnboarded } | { kind: 'unmanaged' };
let providedContext: Ctx = { kind: 'unmanaged' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: Ctx) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  // El menú de cuenta vuelve al Inicio al cambiar de empresa.
  useNavigate: () => async () => undefined,
  Link: ({ children, to, ...props }: { children: ReactNode; to?: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  // Layout usa useRouterState para la entrada activa del menú.
  useRouterState: () => '/app/ofertas',
}));

const useOffersMineMock = vi.fn();
vi.mock('../hooks/use-offers.js', () => ({
  useOffersMine: useOffersMineMock,
}));

const useViajesAbiertosMock = vi.fn();
vi.mock('../hooks/use-marketplace.js', () => ({
  useViajesAbiertos: useViajesAbiertosMock,
  useReclamarViajeMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../components/offers/ViajeAbiertoCard.js', () => ({
  ViajeAbiertoCard: (props: { viaje: { id: string } }) => (
    <div data-testid="viaje-abierto-card" data-id={props.viaje.id} />
  ),
}));

const signOutUserMock = vi.fn();
vi.mock('../hooks/use-auth.js', () => ({
  signOutUser: signOutUserMock,
}));

vi.mock('../components/offers/OfferCard.js', () => ({
  OfferCard: (props: { offer: { id: string } }) => (
    <div data-testid="offer-card" data-id={props.offer.id} />
  ),
}));

vi.mock('../components/EmptyState.js', () => ({
  EmptyState: (props: { title: string }) => <div data-testid="empty-state">{props.title}</div>,
}));

vi.mock('../components/ServicioNoActivo.js', () => ({
  ServicioNoActivo: ({ titulo }: { titulo: string }) => (
    <div data-testid="servicio-no-activo">{titulo}</div>
  ),
}));

// El dato de retornos se fija por prueba; la pieza que lo dibuja es la real.
let retornosDelMes: unknown;
vi.mock('../components/retornos/RetornosDelMes.js', async (original) => ({
  ...(await original<typeof import('../components/retornos/RetornosDelMes.js')>()),
  useRetornosDelMes: () => retornosDelMes,
}));

const { OfertasRoute } = await import('./ofertas.js');

function makeMe(isTransportista: boolean): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u', full_name: 'Felipe', email: 'a@b.cl' } as MeOnboarded['user'],
    memberships: [],
    active_membership: {
      id: 'm',
      role: 'dueno',
      status: 'activa',
      joined_at: null,
      empresa: {
        id: 'e1',
        legal_name: 'Booster SpA',
        rut: '76',
        is_generador_carga: false,
        is_transportista: isTransportista,
        status: 'activa',
      },
    } as MeOnboarded['active_membership'],
  } as MeOnboarded;
}

beforeEach(() => {
  vi.clearAllMocks();
  retornosDelMes = undefined;
  providedContext = { kind: 'unmanaged' };
  useViajesAbiertosMock.mockReturnValue({
    isLoading: false,
    isError: false,
    data: { viajes: [] },
    refetch: vi.fn(),
    isFetching: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OfertasRoute', () => {
  it('contexto no onboarded → no renderiza', () => {
    const { container } = renderWithQueryClient(<OfertasRoute />);
    expect(container.querySelector('h1')).toBeNull();
  });

  it('el pie muestra los retornos con carga del mes (.specs/retornos-vacios)', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({ isLoading: false, isError: false, data: { offers: [] } });
    retornosDelMes = {
      mes: '2026-11',
      viajes_entregados: 12,
      retornos: { con_carga: 4, vacios: 7, por_resolver: 1 },
      km_vacios: 1840,
      km_evitados: 310,
      km_evitados_spot: 310,
      ventana_horas: 48,
    };
    renderWithQueryClient(<OfertasRoute />);
    const pie = screen.getByTestId('ofertas-retornos');
    expect(pie).toHaveTextContent('Este mes 4 de tus viajes fueron retornos con carga');
    expect(screen.getByTestId('retornos-km-evitados')).toHaveTextContent('unos 310 km');
    expect(pie).toHaveTextContent('Estimado');
  });

  it('sin retornos con carga el pie queda vacío', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({ isLoading: false, isError: false, data: { offers: [] } });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByTestId('ofertas-retornos')).toBeEmptyDOMElement();
  });

  it('empresa no transportista → warning', () => {
    providedContext = { kind: 'onboarded', me: makeMe(false) };
    useOffersMineMock.mockReturnValue({ isLoading: false, isError: false, data: undefined });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByText(/no opera como carrier/)).toBeInTheDocument();
  });

  it('carrier + loading → "Cargando ofertas"', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByText(/Cargando ofertas/)).toBeInTheDocument();
  });

  it('carrier + error → mensaje de error', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByText(/No pudimos cargar las ofertas/)).toBeInTheDocument();
  });

  it('carrier + offers vacías → EmptyState', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { offers: [] },
      refetch: vi.fn(),
      isFetching: false,
    });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('carrier + offers presentes → renderiza OfferCard por cada uno', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        offers: [
          { id: 'o1', status: 'pendiente' },
          { id: 'o2', status: 'pendiente' },
        ],
      },
      refetch: vi.fn(),
      isFetching: false,
    });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getAllByTestId('offer-card')).toHaveLength(2);
  });

  it('click Actualizar → refetch ofertas y marketplace', () => {
    const refetch = vi.fn();
    const refetchAbiertos = vi.fn();
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { offers: [] },
      refetch,
      isFetching: false,
    });
    useViajesAbiertosMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { viajes: [] },
      refetch: refetchAbiertos,
      isFetching: false,
    });
    renderWithQueryClient(<OfertasRoute />);
    screen.getByRole('button', { name: /Actualizar/ }).click();
    expect(refetch).toHaveBeenCalled();
    expect(refetchAbiertos).toHaveBeenCalled();
  });

  it('carrier dueño → sección Otras cargas en tu zona', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { offers: [] },
      refetch: vi.fn(),
      isFetching: false,
    });
    useViajesAbiertosMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { viajes: [{ id: 'v1' }] },
      refetch: vi.fn(),
      isFetching: false,
    });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByText(/Otras cargas en tu zona/)).toBeInTheDocument();
    expect(screen.getByTestId('viaje-abierto-card')).toBeInTheDocument();
  });

  it('isFetching=true → botón muestra "Actualizando"', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { offers: [] },
      refetch: vi.fn(),
      isFetching: true,
    });
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByRole('button', { name: /Actualizando/ })).toBeDisabled();
  });

  it('click Salir (menú de cuenta) → signOutUser', async () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    useOffersMineMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { offers: [] },
      refetch: vi.fn(),
      isFetching: false,
    });
    renderWithQueryClient(<OfertasRoute />);
    screen.getByTestId('menu-cuenta').click();
    (await screen.findByRole('button', { name: /Salir/ })).click();
    expect(signOutUserMock).toHaveBeenCalled();
  });

  it('empresa sin ofertas de carga: muestra que el servicio no está activo y no pide ofertas', () => {
    const me = makeMe(true);
    Object.assign(me.active_membership?.empresa ?? {}, { recibe_ofertas_carga: false });
    providedContext = { kind: 'onboarded', me };
    renderWithQueryClient(<OfertasRoute />);
    expect(screen.getByTestId('servicio-no-activo')).toHaveTextContent('Ofertas de Booster Spot');
    expect(useOffersMineMock).not.toHaveBeenCalled();
  });
});
