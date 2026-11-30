import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RootRoute,
  Route,
  Router,
  RouterProvider,
  createMemoryHistory,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';
import { PublicTrackingRoute, formatAge } from './public-tracking.js';

const VALID_TOKEN = '550e8400-e29b-41d4-a716-446655440000';

function renderWithRouter(token: string): ReactNode {
  const rootRoute = new RootRoute({ component: () => <PublicTrackingRoute /> });
  const trackingRoute = new Route({
    getParentRoute: () => rootRoute,
    path: '/tracking/$token',
    component: () => <PublicTrackingRoute />,
  });
  const routeTree = rootRoute.addChildren([trackingRoute]);
  const router = new Router({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/tracking/${token}`] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('formatAge', () => {
  it('<60s → "Xs"', () => {
    expect(formatAge(30)).toBe('30s');
    expect(formatAge(0)).toBe('0s');
    expect(formatAge(59)).toBe('59s');
  });

  it('<60min → "X min"', () => {
    expect(formatAge(60)).toBe('1 min');
    expect(formatAge(120)).toBe('2 min');
    expect(formatAge(3599)).toBe('59 min');
  });

  it('>=60min → "Xh Ymin"', () => {
    expect(formatAge(3600)).toBe('1h');
    expect(formatAge(3661)).toBe('1h 1min');
    expect(formatAge(7200)).toBe('2h');
    expect(formatAge(7320)).toBe('2h 2min');
  });
});

describe('PublicTrackingRoute', () => {
  it('renderiza loading mientras carga', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => undefined));
    render(renderWithRouter(VALID_TOKEN));
    // El router carga async; esperamos al primer render del componente.
    await waitFor(() => expect(screen.getByText(/cargando seguimiento/i)).toBeInTheDocument());
  });

  it('renderiza error not-found para 404', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new ApiError(404, 'not_found', { error: 'not_found' }));
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() =>
      expect(screen.getByText(/link de seguimiento no válido/i)).toBeInTheDocument(),
    );
  });

  it('renderiza status + ruta + vehículo + posición cuando hay data', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-XYZ987',
        status: 'en_proceso',
        origin_address: 'Las Condes, Metropolitana',
        destination_address: 'La Serena, Coquimbo',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: {
        timestamp: '2026-05-10T15:00:00Z',
        latitude: -33.4172,
        longitude: -70.6063,
        speed_kmh: 65,
      },
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      eta_minutes: null,
    });
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByText(/^En camino$/)).toBeInTheDocument());
    expect(screen.getByText(/BOO-XYZ987/i)).toBeInTheDocument();
    expect(screen.getByText(/Las Condes, Metropolitana/i)).toBeInTheDocument();
    expect(screen.getByText(/La Serena, Coquimbo/i)).toBeInTheDocument();
    expect(screen.getByText(/Camión 3\/4/i)).toBeInTheDocument();
    expect(screen.getByText(/\*\*\*AS12/i)).toBeInTheDocument();
    expect(screen.getByText(/65 km\/h/i)).toBeInTheDocument();
    // Coordenadas formateadas
    expect(screen.getByText(/-33\.41720/i)).toBeInTheDocument();
  });

  it('el pie nombra al operador y enlaza a los términos; el mapa externo no envía referrer', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-PIE001',
        status: 'en_proceso',
        origin_address: 'Las Condes, Metropolitana',
        destination_address: 'La Serena, Coquimbo',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: {
        timestamp: '2026-05-10T15:00:00Z',
        latitude: -33.4172,
        longitude: -70.6063,
        speed_kmh: 65,
      },
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      eta_minutes: null,
    });
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() =>
      expect(screen.getByText(/Servicio operado por Booster Chile SpA/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: /términos/i })).toHaveAttribute(
      'href',
      '/legal/terminos',
    );
    const mapa = screen.getByRole('link', { name: /Ver en Google Maps/i });
    expect(mapa.getAttribute('rel')).toContain('noreferrer');
  });

  it('NO muestra plate completa en el DOM', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-X',
        status: 'asignado',
        origin_address: 'A',
        destination_address: 'B',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_pequeno', plate_partial: '***GR99' },
      position: null,
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      eta_minutes: null,
    });
    const { container } = render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByText(/^Asignado$/)).toBeInTheDocument());
    // Defensa: el DOM completo no debe contener "TOPSECRET" ni similar.
    expect(container.textContent).not.toMatch(/[A-Z]{6,}\d/);
  });

  it('posición ausente → muestra mensaje "sin posición reciente"', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-X',
        status: 'asignado',
        origin_address: 'A',
        destination_address: 'B',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: null,
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      eta_minutes: null,
    });
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByText(/sin posición reciente/i)).toBeInTheDocument());
  });

  it('progress disponible → muestra avg_speed + age', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-X',
        status: 'en_proceso',
        origin_address: 'A',
        destination_address: 'B',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: {
        timestamp: '2026-05-10T15:00:00Z',
        latitude: -33,
        longitude: -70,
        speed_kmh: 60,
      },
      progress: { avg_speed_kmh_last_15min: 67.3, last_position_age_seconds: 90 },
      eta_minutes: null,
    });
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByTestId('progress-card')).toBeInTheDocument());
    expect(screen.getByText(/67 km\/h/i)).toBeInTheDocument();
    expect(screen.getByText(/hace 1 min/i)).toBeInTheDocument();
  });

  // ---- Tracking en vivo unificado (.specs/tracking-live-unificado/) ----

  function liveResponse(over: {
    position_source: 'teltonika' | 'mobile' | null;
    eta_minutes: number | null;
  }) {
    return {
      status: 'found',
      trip: {
        tracking_code: 'BOO-XDIPN3',
        status: 'en_proceso',
        origin_address: 'A',
        destination_address: 'B',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: {
        timestamp: '2026-09-20T15:00:00Z',
        latitude: -33.4172,
        longitude: -70.6063,
        speed_kmh: 60,
      },
      progress: { avg_speed_kmh_last_15min: 60, last_position_age_seconds: 20 },
      ...over,
    };
  }

  it('fuente móvil + ETA → «Llegada estimada» y «teléfono del conductor»', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      liveResponse({ position_source: 'mobile', eta_minutes: 95 }),
    );
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByTestId('progress-card')).toBeInTheDocument());
    expect(screen.getByText(/Llegada estimada/i)).toHaveTextContent('en 1 h 35 min');
    expect(screen.getByText(/teléfono del conductor/i)).toBeInTheDocument();
  });

  it('fuente Teltonika → «GPS del vehículo»', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      liveResponse({ position_source: 'teltonika', eta_minutes: 12 }),
    );
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByTestId('progress-card')).toBeInTheDocument());
    expect(screen.getByText(/Llegada estimada/i)).toHaveTextContent('en 12 min');
    expect(screen.getByText(/GPS del vehículo/i)).toBeInTheDocument();
  });

  it('con posición pero sin ETA → degradación explícita «no disponible aún»', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      liveResponse({ position_source: 'mobile', eta_minutes: null }),
    );
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByTestId('progress-card')).toBeInTheDocument());
    expect(screen.getByText(/Llegada estimada/i)).toHaveTextContent('no disponible aún');
  });

  it('botón refresh dispara invalidate (visible)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      status: 'found',
      trip: {
        tracking_code: 'BOO-X',
        status: 'asignado',
        origin_address: 'A',
        destination_address: 'B',
        cargo_type: 'carga_seca',
      },
      vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
      position: null,
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      eta_minutes: null,
    });
    render(renderWithRouter(VALID_TOKEN));
    await waitFor(() => expect(screen.getByLabelText(/refrescar/i)).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(/refrescar/i));
    // Después del click, la query se invalida y se vuelve a llamar.
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  const entregado = (extra: Record<string, unknown> = {}) => ({
    status: 'found',
    trip: {
      tracking_code: 'BOO-X',
      status: 'entregado',
      origin_address: 'A',
      destination_address: 'B',
      cargo_type: 'carga_seca',
    },
    vehicle: { type: 'camion_3_4', plate_partial: '***AS12' },
    position: null,
    progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
    eta_minutes: null,
    ...extra,
  });

  it('entregado → el bloque dice «Tu carga llegó», aun con un API que no manda entrega ni huella', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(entregado());
    render(renderWithRouter(VALID_TOKEN));
    const bloque = await screen.findByTestId('bloque-fase');
    expect(bloque).toHaveAttribute('data-fase', 'entregado');
    expect(bloque).toHaveTextContent('Entregada');
    expect(bloque).toHaveTextContent('Tu carga llegó.');
    expect(screen.queryByTestId('huella-publica')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bloque-fase-detalle')).not.toBeInTheDocument();
    // Con la carga entregada no se habla de la posición del camión.
    expect(screen.queryByText('Sin posición reciente')).not.toBeInTheDocument();
    expect(screen.queryByTestId('progress-card')).not.toBeInTheDocument();
  });

  it('entregado lejos del destino → «sin evidencia de posición», con la huella y su sello', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      entregado({
        entrega: { entregado_en: '2026-11-24T19:48:00.000Z', con_evidencia_posicion: false },
        huella: { kg_co2e: 12.4, presentacion: 'estimado' },
      }),
    );
    render(renderWithRouter(VALID_TOKEN));
    const bloque = await screen.findByTestId('bloque-fase');
    expect(bloque).toHaveTextContent('Entregada · 24 nov a las 16:48');
    expect(screen.getByTestId('bloque-fase-detalle')).toHaveTextContent(
      'Entrega sin evidencia de posición.',
    );
    const huella = screen.getByTestId('huella-publica');
    expect(huella).toHaveTextContent('12,4');
    expect(huella).toHaveTextContent('Estimado');
  });

  it('entregado en el destino → lo dice', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      entregado({
        entrega: { entregado_en: '2026-11-24T19:48:00.000Z', con_evidencia_posicion: true },
      }),
    );
    render(renderWithRouter(VALID_TOKEN));
    expect(await screen.findByTestId('bloque-fase-detalle')).toHaveTextContent(
      'La entrega se confirmó en el destino.',
    );
  });

  it('cada fase abre con un bloque distinto; un viaje cancelado conserva la tarjeta de estado', async () => {
    const con = (status: string) => ({ ...entregado(), trip: { ...entregado().trip, status } });
    const espia = vi.spyOn(api, 'get').mockResolvedValue(con('asignado'));
    const primera = render(renderWithRouter(VALID_TOKEN));
    const proximo = await screen.findByTestId('bloque-fase');
    expect(proximo).toHaveAttribute('data-fase', 'proximo');
    expect(proximo).toHaveTextContent('Tu carga tiene camión asignado.');
    primera.unmount();

    espia.mockResolvedValue(con('en_proceso'));
    const segunda = render(renderWithRouter(VALID_TOKEN));
    const enCamino = await screen.findByTestId('bloque-fase');
    expect(enCamino).toHaveAttribute('data-fase', 'en_camino');
    expect(enCamino).toHaveTextContent('Tu carga viene en camino.');
    segunda.unmount();

    espia.mockResolvedValue(con('cancelado'));
    render(renderWithRouter(VALID_TOKEN));
    expect(await screen.findByText('Cancelado')).toBeInTheDocument();
    expect(screen.queryByTestId('bloque-fase')).not.toBeInTheDocument();
  });
});
