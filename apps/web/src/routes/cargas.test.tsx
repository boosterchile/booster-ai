import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Ctx = { kind: 'onboarded'; me: MeOnboarded } | { kind: 'unmanaged' };
let providedContext: Ctx = { kind: 'unmanaged' };
let busqueda: { repetir?: string; desde?: string } = {};

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: Ctx) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a>,
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: 'trip-1' }),
  useSearch: () => busqueda,
}));

vi.mock('../components/Layout.js', () => ({
  Layout: ({ children, title }: { children: ReactNode; title: string }) => (
    <div data-testid="layout" data-title={title}>
      {children}
    </div>
  ),
}));

vi.mock('../components/EmptyState.js', () => ({
  EmptyState: ({ title }: { title: string }) => <div data-testid="empty-state">{title}</div>,
  emptyStateActionClass: 'btn',
}));

vi.mock('../components/map/VehicleMap.js', () => ({
  VehicleMap: () => <div data-testid="vehicle-map" />,
}));

const {
  CargasListRoute,
  CargasNuevoRoute,
  CargasDetalleRoute,
  CargasEditarRoute,
  cambiaAlgoMaterial,
  formDesdeDetalle,
  mensajeErrorEdicion,
  ventanaEnPalabras,
  ventanaParaRepetir,
} = await import('./cargas.js');
const { ApiError } = await import('../lib/api-client.js');

// jsdom no implementa scrollIntoView. useScrollToFirstError lo llama al
// submit con errores y, sin stub, desmonta el árbol del test.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

function makeMe(isShipper: boolean): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u', full_name: 'F' } as MeOnboarded['user'],
    memberships: [],
    active_membership: {
      id: 'm',
      role: 'dueno',
      status: 'activa',
      joined_at: null,
      empresa: {
        id: 'e',
        legal_name: 'E',
        rut: '76',
        is_generador_carga: isShipper,
        is_transportista: false,
        status: 'activa',
      },
    } as MeOnboarded['active_membership'],
  } as MeOnboarded;
}

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  providedContext = { kind: 'unmanaged' };
  busqueda = {};
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('CargasListRoute', () => {
  it('no onboarded → no renderiza', () => {
    const { container } = wrap(<CargasListRoute />);
    expect(container.querySelector('[data-testid="layout"]')).toBeNull();
  });

  it('no shipper → "Sin permisos"', () => {
    providedContext = { kind: 'onboarded', me: makeMe(false) };
    wrap(<CargasListRoute />);
    expect(screen.getByText(/generador de carga/i)).toBeInTheDocument();
  });

  it('shipper + lista vacía → mensaje "No tienes cargas activas"', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({ trip_requests: [] });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasListRoute />);
    await waitFor(() => expect(screen.getByText('No tienes cargas activas')).toBeInTheDocument());
  });

  it('shipper + lista con un trip → renderiza tracking code', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_requests: [
        {
          id: 't1',
          tracking_code: 'BST-001',
          status: 'esperando_match',
          origin_address_raw: 'Av X',
          origin_region_code: 'XIII',
          destination_address_raw: 'Av Y',
          destination_region_code: 'V',
          cargo_type: 'carga_seca',
          cargo_weight_kg: 5000,
          cargo_volume_m3: null,
          pickup_window_start: null,
          pickup_window_end: null,
          created_at: '2026-05-10T10:00:00Z',
        },
      ],
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasListRoute />);
    await waitFor(() => expect(screen.getAllByText(/BST-001/).length).toBeGreaterThan(0));
  });
});

describe('CargasNuevoRoute', () => {
  it('no onboarded → no renderiza', () => {
    const { container } = wrap(<CargasNuevoRoute />);
    expect(container.querySelector('[data-testid="layout"]')).toBeNull();
  });

  it('no shipper → "Sin permisos"', () => {
    providedContext = { kind: 'onboarded', me: makeMe(false) };
    wrap(<CargasNuevoRoute />);
    expect(screen.getByText(/Sin permisos|no opera como generador/i)).toBeInTheDocument();
  });

  it('shipper → renderiza Layout con form', () => {
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    expect(screen.getByTestId('layout')).toBeInTheDocument();
  });

  it('al enviar vacío muestra dirección, región y fecha juntas', async () => {
    const user = userEvent.setup();
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    expect(await screen.findAllByText('Selecciona una fecha y hora')).toHaveLength(2);
    expect(screen.getAllByText('Ingresa una dirección (mínimo 5 caracteres)')).toHaveLength(2);
    expect(screen.getAllByText('Selecciona una región')).toHaveLength(2);
    expect(screen.getByText('Ingresa el peso en kg')).toBeInTheDocument();
  });

  it('Compañía 4425 con región y comuna no marca la dirección como inválida', async () => {
    const user = userEvent.setup();
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await user.type(screen.getByLabelText(/Dirección de recogida/), 'Compañía 4425');
    const region = screen.getAllByLabelText(/Región/)[0];
    const comuna = screen.getAllByLabelText('Comuna')[0];
    if (!region || !comuna) {
      throw new Error('faltan los selectores de región y comuna');
    }
    await user.selectOptions(region, 'XIII');
    await user.selectOptions(comuna, '13101');
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    expect(screen.getAllByText('Ingresa una dirección (mínimo 5 caracteres)')).toHaveLength(1);
    expect(region).toHaveValue('XIII');
    expect(comuna).toHaveValue('13101');
  });

  it('después de un envío vacío, corregir los campos publica la carga', async () => {
    const user = userEvent.setup();
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    expect(await screen.findAllByText('Selecciona una región')).toHaveLength(2);
    // useScrollToFirstError enfoca el primer error (Desde) 50 ms después del
    // submit. Si el tipeo arranca antes, ese foco se roba a mitad de la
    // dirección y el envío corregido no llega a publicarse.
    await waitFor(() => {
      expect(screen.getByLabelText(/Desde/)).toHaveFocus();
    });

    await user.type(screen.getByLabelText(/Dirección de recogida/), 'Av. Apoquindo 5550');
    await user.type(screen.getByLabelText(/Dirección de entrega/), 'Av. Pajaritos 3000');
    const regiones = screen.getAllByLabelText(/Región/);
    const origen = regiones[0];
    const destino = regiones[1];
    if (!origen || !destino) {
      throw new Error('faltan los selectores de región');
    }
    await user.selectOptions(origen, 'XIII');
    await user.selectOptions(destino, 'VIII');
    await user.type(screen.getByLabelText(/Peso/), '8000');
    const local = (fecha: Date) => {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
    };
    fireEvent.change(screen.getByLabelText(/Desde/), {
      target: { value: local(new Date(Date.now() + 2 * 60 * 60 * 1000)) },
    });
    fireEvent.change(screen.getByLabelText(/Hasta/), {
      target: { value: local(new Date(Date.now() + 6 * 60 * 60 * 1000)) },
    });
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
  });
});

// seguimiento-por-correo: correo opcional del destinatario en el formulario.
describe('CargasNuevoRoute — lugares guardados y repetir (frente 6)', () => {
  const SUCURSAL = {
    id: '22222222-2222-4222-8222-222222222222',
    nombre: 'Bodega Coquimbo',
    address_street: 'Miraflores 475',
    address_city: 'Coquimbo',
    address_region: 'IV',
    latitude: -29.9533,
    longitude: -71.3436,
    is_active: true,
  };
  const DESTINO_USADO = {
    address_raw: 'Av. Balmaceda 1111, La Serena',
    region_code: 'IV',
    comuna_code: '04101',
    latitude: -29.912,
    longitude: -71.251,
    retiros: 0,
    entregas: 6,
    ultimo_uso: '2026-11-20T12:00:00.000Z',
  };
  const local = (fecha: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
  };

  const retiro = () => within(screen.getByTestId('lugares-origin_address_raw'));
  const entrega = () => within(screen.getByTestId('lugares-destination_address_raw'));
  const bodegaDeRetiro = async () => {
    await screen.findByTestId('lugares-origin_address_raw');
    return retiro().getByRole('radio', { name: /Bodega Coquimbo/ });
  };

  function mockGet(detalle?: Record<string, unknown>) {
    return vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/sucursales') {
        return { sucursales: [SUCURSAL] };
      }
      if (path === '/trip-requests-v2/lugares-usados') {
        return { lugares: [DESTINO_USADO] };
      }
      if (detalle && path.startsWith('/trip-requests-v2/')) {
        return { trip_request: detalle, events: [], assignment: null, metrics: null };
      }
      throw new Error(`GET inesperado: ${path}`);
    });
  }

  it('publica desde la sucursal a un destino ya usado sin que aparezca un campo de dirección', async () => {
    const user = userEvent.setup();
    mockGet();
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);

    await user.click(await bodegaDeRetiro());
    await user.click(screen.getByRole('radio', { name: /Av\. Balmaceda 1111, La Serena/ }));
    expect(screen.queryByLabelText(/Dirección de recogida/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Dirección de entrega/)).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Av\. Balmaceda 1111/ })).toHaveAccessibleName(
      /6 entregas/,
    );

    await user.type(screen.getByLabelText(/Peso/), '10000');
    const desde = new Date(Date.now() + 24 * 3_600_000);
    fireEvent.change(screen.getByLabelText(/Desde/), { target: { value: local(desde) } });
    fireEvent.change(screen.getByLabelText(/Hasta/), {
      target: { value: local(new Date(desde.getTime() + 2 * 3_600_000)) },
    });
    expect(screen.getByTestId('antes-de-publicar')).toHaveTextContent('Coquimbo → La Serena');
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      origin: {
        address_raw: 'Miraflores 475, Coquimbo',
        region_code: 'IV',
        comuna_code: '04102',
        latitude: -29.9533,
        longitude: -71.3436,
      },
      destination: {
        address_raw: 'Av. Balmaceda 1111, La Serena',
        region_code: 'IV',
        comuna_code: '04101',
        latitude: -29.912,
        longitude: -71.251,
      },
    });
  });

  it('sin elegir lugar avisa en el grupo, y «Otra dirección» abre el campo de siempre', async () => {
    const user = userEvent.setup();
    mockGet();
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await bodegaDeRetiro();
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    expect(await screen.findByText('Elige dónde se retira la carga')).toBeInTheDocument();
    expect(screen.getByText('Elige dónde se entrega la carga')).toBeInTheDocument();

    const otras = screen.getAllByRole('radio', { name: /Otra dirección/ });
    await user.click(otras[0] as HTMLElement);
    expect(screen.getByLabelText(/Dirección de recogida/)).toHaveValue('');
    expect(screen.queryByLabelText(/Dirección de entrega/)).not.toBeInTheDocument();
  });

  it('?desde= deja la sucursal elegida como retiro', async () => {
    mockGet();
    busqueda = { desde: SUCURSAL.id };
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    expect(await bodegaDeRetiro()).toBeChecked();
    expect(entrega().getByRole('radio', { name: /Bodega Coquimbo/ })).not.toBeChecked();
  });

  it('?repetir= copia la carga, propone mañana a la misma hora y publica una nueva', async () => {
    const user = userEvent.setup();
    const original = {
      id: '33333333-3333-4333-8333-333333333333',
      tracking_code: 'BOO-QSJHEI',
      status: 'entregado',
      origin_address_raw: 'Miraflores 475, Coquimbo',
      origin_region_code: 'IV',
      origin_comuna_code: '04102',
      origin_latitude: -29.9533,
      origin_longitude: -71.3436,
      destination_address_raw: 'Av. Balmaceda 1111, La Serena',
      destination_region_code: 'IV',
      destination_comuna_code: '04101',
      destination_latitude: -29.912,
      destination_longitude: -71.251,
      cargo_type: 'carga_seca',
      cargo_weight_kg: 10000,
      cargo_volume_m3: null,
      cargo_description: 'Fruta en cajas',
      pickup_window_start: '2026-11-24T18:00:00.000Z',
      pickup_window_end: '2026-11-24T20:00:00.000Z',
      proposed_price_clp: 60000,
      modalidad_carga: 'spot',
      consignee: { name: 'Marta Rojas', phone_e164: '+56911111111', email: null },
      notes: 'Andén 2',
      reference: 'PO-77',
      created_at: '2026-11-23T12:00:00.000Z',
      updated_at: '2026-11-24T21:00:00.000Z',
      certificate_issued_at: null,
    };
    mockGet(original);
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    busqueda = { repetir: original.id };
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);

    expect(await screen.findByRole('heading', { name: 'Repetir BOO-QSJHEI' })).toBeInTheDocument();
    expect(screen.getByTestId('aviso-repetir')).toBeInTheDocument();
    expect(await bodegaDeRetiro()).toBeChecked();
    expect(screen.getByRole('radio', { name: /Av\. Balmaceda 1111/ })).toBeChecked();
    expect(screen.getByLabelText(/Peso/)).toHaveValue(10000);
    expect(screen.getByLabelText('Referencia')).toHaveValue('');

    // Solo cambia la fecha: pasado mañana, a las mismas horas.
    const inicio = new Date(original.pickup_window_start);
    const nuevoInicio = new Date(Date.now() + 2 * 24 * 3_600_000);
    nuevoInicio.setHours(inicio.getHours(), inicio.getMinutes(), 0, 0);
    const nuevoFin = new Date(nuevoInicio.getTime() + 2 * 3_600_000);
    fireEvent.change(screen.getByLabelText(/Desde/), { target: { value: local(nuevoInicio) } });
    fireEvent.change(screen.getByLabelText(/Hasta/), { target: { value: local(nuevoFin) } });
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[0]).toBe('/trip-requests-v2');
    const cuerpo = post.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(cuerpo).toMatchObject({
      origin: { address_raw: 'Miraflores 475, Coquimbo', latitude: -29.9533 },
      destination: { address_raw: 'Av. Balmaceda 1111, La Serena', longitude: -71.251 },
      cargo: { cargo_type: 'carga_seca', weight_kg: 10000, description: 'Fruta en cajas' },
      proposed_price_clp: 60000,
      consignee: { name: 'Marta Rojas', phone_e164: '+56911111111' },
      notes: 'Andén 2',
      pickup_window: { start_at: nuevoInicio.toISOString(), end_at: nuevoFin.toISOString() },
    });
    expect(cuerpo).not.toHaveProperty('reference');
  });
});

describe('CargasNuevoRoute — cómo se asigna (ADR-095)', () => {
  const local = (fecha: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
  };
  const SUCURSAL = {
    id: '22222222-2222-4222-8222-222222222222',
    nombre: 'Bodega Coquimbo',
    address_street: 'Miraflores 475',
    address_city: 'Coquimbo',
    address_region: 'IV',
    latitude: -29.9533,
    longitude: -71.3436,
    is_active: true,
  };

  function mockGet(formas: string[]) {
    return vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/sucursales') {
        return { sucursales: [SUCURSAL] };
      }
      if (path === '/trip-requests-v2/lugares-usados') {
        return {
          lugares: [
            {
              address_raw: 'Av. Balmaceda 1111, La Serena',
              region_code: 'IV',
              comuna_code: '04101',
              latitude: -29.912,
              longitude: -71.251,
              retiros: 0,
              entregas: 3,
              ultimo_uso: '2026-11-20T12:00:00.000Z',
            },
          ],
        };
      }
      if (path.startsWith('/trip-requests-v2/formas-asignacion')) {
        return {
          modalidad: 'programada',
          formas,
          por_defecto: formas.includes('elijo_yo') ? 'elijo_yo' : 'automatica',
          plazo_por_defecto_minutos: 1440,
          invitados_por_defecto: 5,
        };
      }
      throw new Error(`GET inesperado: ${path}`);
    });
  }

  async function llenar(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByTestId('lugares-origin_address_raw');
    await user.click(
      within(screen.getByTestId('lugares-origin_address_raw')).getByRole('radio', {
        name: /Bodega Coquimbo/,
      }),
    );
    await user.click(screen.getByRole('radio', { name: /Av\. Balmaceda 1111/ }));
    await user.type(screen.getByLabelText(/Peso/), '10000');
    const desde = new Date(Date.now() + 72 * 3_600_000);
    fireEvent.change(screen.getByLabelText(/Desde/), { target: { value: local(desde) } });
    fireEvent.change(screen.getByLabelText(/Hasta/), {
      target: { value: local(new Date(desde.getTime() + 2 * 3_600_000)) },
    });
  }

  it('con las formas apagadas el bloque no aparece y la carga sale sin él', async () => {
    const user = userEvent.setup();
    mockGet(['automatica']);
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await llenar(user);
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(expect.stringMatching(/formas-asignacion/)),
    );
    expect(screen.queryByTestId('como-se-asigna')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[1]).not.toHaveProperty('asignacion');
  });

  it('con «Elijo yo» encendida se elige la forma, el plazo y los invitados', async () => {
    const user = userEvent.setup();
    mockGet(['automatica', 'elijo_yo']);
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await llenar(user);

    const bloque = within(await screen.findByTestId('como-se-asigna'));
    // Nace en automática aunque se sugiera «Elijo yo»: nada cambia sin que el generador lo pida.
    expect(bloque.getByRole('radio', { name: /Automática/ })).toBeChecked();
    expect(bloque.getByRole('radio', { name: /Elijo yo · sugerida/ })).not.toBeChecked();
    expect(bloque.queryByLabelText('Plazo para elegir')).not.toBeInTheDocument();

    await user.click(bloque.getByRole('radio', { name: /Elijo yo/ }));
    await user.selectOptions(bloque.getByLabelText('Plazo para elegir'), '360');
    await user.selectOptions(bloque.getByLabelText('A cuántos transportistas invitar'), 'todos');
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      asignacion: { forma: 'elijo_yo', plazo_minutos: 360, invitados: 'todos' },
    });
  });
});

describe('ventanaEnPalabras', () => {
  it('el mismo día se dice una vez, con las horas en 24 h', () => {
    expect(ventanaEnPalabras('2026-12-01T15:00', '2026-12-01T17:00')).toBe(
      'martes, 1 de diciembre, entre 15:00 y 17:00',
    );
  });

  it('una ventana que cruza de día nombra los dos, y sin fechas no dice nada', () => {
    expect(ventanaEnPalabras('2026-12-01T22:00', '2026-12-02T06:00')).toBe(
      'Desde martes, 1 de diciembre a las 22:00 hasta miércoles, 2 de diciembre a las 06:00',
    );
    expect(ventanaEnPalabras('', '2026-12-02T06:00')).toBeNull();
  });
});

describe('ventanaParaRepetir', () => {
  it('propone mañana a las mismas horas y con la misma duración', () => {
    const ahora = new Date(2026, 10, 30, 16, 20);
    const inicio = new Date(2026, 10, 24, 15, 0);
    const fin = new Date(2026, 10, 24, 17, 30);
    expect(ventanaParaRepetir(inicio.toISOString(), fin.toISOString(), ahora)).toEqual({
      desde: '2026-12-01T15:00',
      hasta: '2026-12-01T17:30',
    });
  });

  it('sin ventana original propone mañana de 09:00 a 11:00', () => {
    expect(ventanaParaRepetir(null, null, new Date(2026, 10, 30, 23, 50))).toEqual({
      desde: '2026-12-01T09:00',
      hasta: '2026-12-01T11:00',
    });
  });
});

describe('CargasNuevoRoute — correo del destinatario', () => {
  /**
   * Clic + pegar en vez de `user.type`: el formulario se re-renderiza entero en
   * cada tecla (`watch()`) y, tecla a tecla, este caso pasaba de los 5 s bajo
   * cobertura en CI. Pegar dispara un solo input con el texto completo.
   */
  async function escribir(
    user: ReturnType<typeof userEvent.setup>,
    campo: HTMLElement,
    texto: string,
  ) {
    await user.click(campo);
    await user.paste(texto);
  }

  async function llenarCargaValida(user: ReturnType<typeof userEvent.setup>) {
    await escribir(user, screen.getByLabelText(/Dirección de recogida/), 'Av. Apoquindo 5550');
    await escribir(user, screen.getByLabelText(/Dirección de entrega/), 'Av. Pajaritos 3000');
    const [origen, destino] = screen.getAllByLabelText(/Región/);
    if (!origen || !destino) {
      throw new Error('faltan los selectores de región');
    }
    await user.selectOptions(origen, 'XIII');
    await user.selectOptions(destino, 'VIII');
    await escribir(user, screen.getByLabelText(/Peso/), '8000');
    const local = (fecha: Date) => {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`;
    };
    fireEvent.change(screen.getByLabelText(/Desde/), {
      target: { value: local(new Date(Date.now() + 2 * 60 * 60 * 1000)) },
    });
    fireEvent.change(screen.getByLabelText(/Hasta/), {
      target: { value: local(new Date(Date.now() + 6 * 60 * 60 * 1000)) },
    });
  }

  it('manda el correo del destinatario junto al nombre', async () => {
    const user = userEvent.setup();
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      trip_request: { id: '11111111-1111-4111-8111-111111111111' },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await llenarCargaValida(user);
    await escribir(user, screen.getByLabelText(/Nombre del destinatario/), 'Bodega La Serena');
    await escribir(user, screen.getByLabelText(/Correo del destinatario/), 'Recepcion@Cliente.CL');
    await escribir(user, screen.getByLabelText(/Notas para el transportista/), 'Andén 4');
    await escribir(user, screen.getByLabelText(/^Referencia/), 'PO-1');
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [, body] = post.mock.calls[0] as [
      string,
      { consignee?: unknown; notes?: string; reference?: string },
    ];
    // editar-anular-cargas §12-P4: notas y referencia al crear.
    expect(body.notes).toBe('Andén 4');
    expect(body.reference).toBe('PO-1');
    // El API lo guarda en minúsculas (schema compartido); la web lo manda tal cual, sin espacios.
    expect(body.consignee).toEqual({ name: 'Bodega La Serena', email: 'Recepcion@Cliente.CL' });
  });

  it('un correo inválido muestra el mensaje bajo el campo y no publica', async () => {
    const user = userEvent.setup();
    const post = vi.spyOn(api, 'post');
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasNuevoRoute />);
    await llenarCargaValida(user);
    await escribir(user, screen.getByLabelText(/Correo del destinatario/), 'no-es-correo');
    await user.click(screen.getByRole('button', { name: 'Publicar carga' }));
    expect(
      await screen.findByText('Ingresa un correo válido, como nombre@empresa.cl'),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('CargasDetalleRoute', () => {
  it('no onboarded → no renderiza', () => {
    const { container } = wrap(<CargasDetalleRoute />);
    expect(container.querySelector('[data-testid="layout"]')).toBeNull();
  });

  it('onboarded + GET ok → renderiza con tracking_code', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status: 'esperando_match',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    await waitFor(() => expect(screen.getAllByText(/BST-999/).length).toBeGreaterThan(0));
  });

  // viaje-por-fases §3.4: el bloque superior cambia con la fase.
  it.each([
    ['asignado', 'proximo', 'Tu carga tiene transportista. La retiran en Coquimbo.'],
    ['en_proceso', 'en_camino', 'Tu carga va en camino a La Serena.'],
    ['entregado', 'entregado', 'Tu carga llegó a La Serena el 24 nov a las 16:48.'],
  ])('carga %s → bloque de fase «%s»', async (status, fase, titulo) => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status,
        origin_address_raw: 'Miraflores 475, Coquimbo',
        origin_region_code: 'IV',
        destination_address_raw: 'Av. Balmaceda 1111, La Serena',
        destination_region_code: 'IV',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: {
        id: 'a-1',
        status: 'asignado',
        agreed_price_clp: 100000,
        accepted_at: '2026-11-24T17:00:00.000Z',
        picked_up_at: '2026-11-24T18:12:00.000Z',
        delivered_at: status === 'entregado' ? '2026-11-24T19:48:00.000Z' : null,
        evidencia_entrega:
          status === 'entregado'
            ? {
                estado: 'lejos',
                distancia_m: 12400,
                con_evidencia_posicion: false,
                receptor_nombre: null,
              }
            : null,
        cancelled_at: null,
        empresa_id: 'e-1',
        empresa_legal_name: 'Transportes del Norte',
        vehicle_id: null,
        vehicle_plate: null,
        vehicle_type: null,
        driver_user_id: null,
        driver_name: null,
        public_tracking_token: null,
        ubicacion_actual: null,
      },
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    const bloque = await screen.findByTestId('bloque-fase');
    expect(bloque).toHaveAttribute('data-fase', fase);
    expect(bloque).toHaveTextContent(titulo);
    if (status === 'entregado') {
      expect(bloque).toHaveTextContent('Entrega sin evidencia de posición.');
    }
  });

  it('una carga sin asignar no tiene bloque de fase', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status: 'esperando_match',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    await waitFor(() => expect(screen.getAllByText(/BST-999/).length).toBeGreaterThan(0));
    expect(screen.queryByTestId('bloque-fase')).not.toBeInTheDocument();
  });

  // editar-anular-cargas §9: «Contacto y notas» en el detalle.
  it.each([
    [true, true],
    [false, false],
  ])('datos libres permitidos=%s → botón Editar visible=%s', async (permitido, visible) => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status: permitido ? 'asignado' : 'entregado',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
        consignee: { name: 'Bodega', phone_e164: null, email: null },
        notes: 'Andén 4',
        reference: 'PO-1',
        acciones_permitidas: { editar_datos_libres: permitido },
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText('Contacto y notas')).toBeInTheDocument();
    expect(screen.getByText('Andén 4')).toBeInTheDocument();
    expect(screen.getByText('PO-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' }) !== null).toBe(visible);
  });

  // editar-anular-cargas §9: anular antes del match, cancelar después.
  const tripBase = {
    id: 'trip-1',
    tracking_code: 'BST-999',
    origin_address_raw: 'A',
    origin_region_code: 'XIII',
    destination_address_raw: 'B',
    destination_region_code: 'V',
    cargo_type: 'carga_seca',
    cargo_weight_kg: 5000,
    cargo_volume_m3: null,
    pickup_window_start: null,
    pickup_window_end: null,
    created_at: '2026-05-10T10:00:00Z',
  };

  it('antes del match ofrece «Anular carga» y no «Cancelar servicio»', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'ofertas_enviadas',
        acciones_permitidas: { editar_datos_libres: true, anular: true, cancelar: false },
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByRole('button', { name: 'Anular carga' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar servicio' })).not.toBeInTheDocument();
  });

  it('asignado ofrece «Cancelar servicio» con el teléfono del conductor', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'asignado',
        acciones_permitidas: { editar_datos_libres: true, anular: false, cancelar: true },
      },
      events: [],
      assignment: {
        id: 'a1',
        status: 'asignado',
        agreed_price_clp: 1000,
        accepted_at: '2026-05-10T11:00:00Z',
        picked_up_at: null,
        delivered_at: null,
        cancelled_at: null,
        empresa_id: 'e2',
        empresa_legal_name: 'Transportes Sur',
        vehicle_id: null,
        vehicle_plate: null,
        vehicle_type: null,
        driver_user_id: 'u-c',
        driver_name: 'Conductor Uno',
        conductor_telefono_e164: '+56977777777',
        ubicacion_actual: null,
      },
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar servicio' }));
    expect(screen.getByText(/llama al conductor: \+56977777777/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular carga' })).not.toBeInTheDocument();
  });

  it('sin acciones de baja (en_proceso) no ofrece anular ni cancelar', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'en_proceso',
        acciones_permitidas: { editar_datos_libres: true, anular: false, cancelar: false },
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    await waitFor(() => expect(screen.getAllByText(/BST-999/).length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: 'Anular carga' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar servicio' })).not.toBeInTheDocument();
  });

  // editar-anular-cargas §9: cambios después del match.
  it('asignado sin cambio pendiente ofrece «Solicitar cambio» y abre el formulario', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'asignado',
        acciones_permitidas: {
          editar_datos_libres: true,
          solicitar_cambio: true,
          retirar_cambio: false,
          anular: false,
          cancelar: true,
        },
        cambio_pendiente: null,
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    fireEvent.click(await screen.findByRole('button', { name: 'Solicitar cambio' }));
    expect(screen.getByRole('form', { name: 'Solicitar cambio' })).toBeInTheDocument();
  });

  it('con un cambio pendiente muestra el aviso con «Retirar solicitud» y no ofrece otro', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'asignado',
        acciones_permitidas: {
          editar_datos_libres: true,
          solicitar_cambio: false,
          retirar_cambio: true,
          anular: false,
          cancelar: true,
        },
        cambio_pendiente: {
          id: 'sol-1',
          cambios: { weight_kg: 2500 },
          valores_anteriores: { weight_kg: 5000 },
          creado_en: '2026-11-09T15:00:00.000Z',
        },
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(
      await screen.findByText('Cambio pendiente de aprobación del transportista'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retirar solicitud' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solicitar cambio' })).not.toBeInTheDocument();
  });

  it('en proceso explica que la carga ya fue recogida', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'en_proceso',
        acciones_permitidas: { editar_datos_libres: true, solicitar_cambio: false },
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText(/La carga ya fue recogida/)).toBeInTheDocument();
  });

  it('una carga anulada muestra quién y cuándo', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'cancelado',
        acciones_permitidas: { editar_datos_libres: false, anular: false, cancelar: false },
        anulacion: { en: '2026-11-09T16:00:00Z', por_nombre: 'Ana Pérez', razon: null },
        cancelacion: null,
      },
      events: [],
      assignment: null,
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText(/Anulada el .* por Ana Pérez\./)).toBeInTheDocument();
  });

  it('en_proceso sin destinatario y con token → muestra el enlace público', async () => {
    const token = '550e8400-e29b-4114-a716-446655440000';
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BOO-PMGQWN',
        status: 'en_proceso',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: {
        id: 'a1',
        status: 'en_proceso',
        agreed_price_clp: 1000,
        accepted_at: '2026-05-10T11:00:00Z',
        picked_up_at: null,
        delivered_at: null,
        cancelled_at: null,
        empresa_id: 'e2',
        empresa_legal_name: 'Van Oosterwyk',
        vehicle_id: 'v1',
        vehicle_plate: 'ABCD12',
        vehicle_type: 'camion',
        driver_user_id: null,
        driver_name: null,
        ubicacion_actual: null,
        public_tracking_token: token,
      },
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    const link = await screen.findByRole('link', { name: /seguimiento público/i });
    expect(link).toHaveAttribute('href', `http://localhost:3000/tracking/${token}`);
  });

  // .specs/defectos-recorrido-2026-12-08 SC3 y SC6
  function detalleCon(status: string) {
    return {
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status,
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: {
        id: 'a1',
        status,
        agreed_price_clp: 1000,
        accepted_at: '2026-05-10T11:00:00Z',
        picked_up_at: null,
        delivered_at: null,
        cancelled_at: null,
        empresa_id: 'e2',
        empresa_legal_name: 'Van Oosterwyk',
        vehicle_id: 'v1',
        vehicle_plate: 'ABCD12',
        vehicle_type: 'camion',
        driver_user_id: null,
        driver_name: null,
        ubicacion_actual: null,
        public_tracking_token: null,
      },
      metrics: {
        distance_km_estimated: '464.85',
        distance_km_actual: '1250.50',
        carbon_emissions_kgco2e_estimated: '40.000',
        carbon_emissions_kgco2e_actual: '39.120',
        precision_method: 'modelado',
        glec_version: 'v3.0',
        route_data_source: 'movil_gps',
        coverage_pct: '96.40',
        certification_level: 'secundario_modeled',
        linea_metodo: 'Distancia medida · Consumo modelado',
        certificate_pdf_url: null,
        certificate_sha256: null,
        certificate_kms_key_version: null,
        certificate_issued_at: null,
      },
    };
  }

  it.each(['entregado', 'cancelado'])(
    'carga en %s → no muestra «Ubicación del vehículo» ni «Ver en vivo»',
    async (status) => {
      vi.spyOn(api, 'get').mockResolvedValueOnce(detalleCon(status));
      providedContext = { kind: 'onboarded', me: makeMe(true) };
      wrap(<CargasDetalleRoute />);
      expect(await screen.findByText('Método de cálculo')).toBeInTheDocument();
      expect(screen.queryByText('Ubicación del vehículo')).toBeNull();
      expect(screen.queryByRole('link', { name: /Ver en vivo/ })).toBeNull();
    },
  );

  it.each(['asignado', 'en_proceso'])(
    'carga en %s → muestra «Ubicación del vehículo»',
    async (status) => {
      vi.spyOn(api, 'get').mockResolvedValueOnce(detalleCon(status));
      providedContext = { kind: 'onboarded', me: makeMe(true) };
      wrap(<CargasDetalleRoute />);
      expect(await screen.findByText('Ubicación del vehículo')).toBeInTheDocument();
    },
  );

  it('las distancias se escriben con coma decimal y punto de miles', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce(detalleCon('entregado'));
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText('464,85 km')).toBeInTheDocument();
    expect(screen.getByText('1.250,5 km')).toBeInTheDocument();
  });

  it('con métricas → muestra «Método de cálculo» con la línea que entrega el API (ADR-077 §4)', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status: 'entregado',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: null,
      metrics: {
        distance_km_estimated: '120.00',
        distance_km_actual: '118.30',
        carbon_emissions_kgco2e_estimated: '40.000',
        carbon_emissions_kgco2e_actual: '39.120',
        precision_method: 'modelado',
        glec_version: 'v3.0',
        route_data_source: 'movil_gps',
        coverage_pct: '96.40',
        certification_level: 'secundario_modeled',
        linea_metodo:
          'Distancia medida por GPS del celular del conductor (cobertura 96 %) · Consumo modelado según GLEC v3.0',
        certificate_pdf_url: null,
        certificate_sha256: null,
        certificate_kms_key_version: null,
        certificate_issued_at: null,
      },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText('Método de cálculo')).toBeInTheDocument();
    expect(
      screen.getByText(/GPS del celular del conductor \(cobertura 96 %\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/parte de tu carga/)).toBeNull();
  });

  it('carga consolidada → dice que la cifra es su parte y cuándo sale el certificado', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        id: 'trip-1',
        tracking_code: 'BST-999',
        status: 'entregado',
        origin_address_raw: 'A',
        origin_region_code: 'XIII',
        destination_address_raw: 'B',
        destination_region_code: 'V',
        cargo_type: 'carga_seca',
        cargo_weight_kg: 5000,
        cargo_volume_m3: null,
        pickup_window_start: null,
        pickup_window_end: null,
        created_at: '2026-05-10T10:00:00Z',
      },
      events: [],
      assignment: null,
      metrics: {
        distance_km_estimated: '120.00',
        distance_km_actual: null,
        carbon_emissions_kgco2e_estimated: '40.000',
        carbon_emissions_kgco2e_actual: null,
        precision_method: 'modelado',
        glec_version: 'v3.0',
        route_data_source: 'teltonika_gps',
        coverage_pct: '100.00',
        certification_level: 'secundario_modeled',
        linea_metodo: 'Consumo modelado según GLEC v3.0',
        certificate_pdf_url: null,
        certificate_sha256: null,
        certificate_kms_key_version: null,
        certificate_issued_at: null,
        consolidacion: { participacion_pct: '42.50' },
      },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText(/parte de tu carga en la ruta/)).toBeInTheDocument();
    expect(screen.getByText('42,50 %')).toBeInTheDocument();
    expect(screen.getByText(/cuando termina la ruta/)).toBeInTheDocument();
    expect(screen.queryByText(/Generando certificado/)).toBeNull();
  });

  // matching-desde-la-carga §3.11 / §11-4: sin patente → «Vehículo por asignar»;
  // el generador no ve si la unidad es de un tercero.
  it('asignado sin patente → «Vehículo por asignar», sin rastro de tercero', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'asignado',
        acciones_permitidas: { editar_datos_libres: true, anular: false, cancelar: true },
      },
      events: [],
      assignment: {
        id: 'a1',
        status: 'asignado',
        agreed_price_clp: 1000,
        accepted_at: '2026-05-10T11:00:00Z',
        picked_up_at: null,
        delivered_at: null,
        cancelled_at: null,
        empresa_id: 'e2',
        empresa_legal_name: 'Transportes Sur',
        vehicle_id: null,
        vehicle_plate: null,
        vehicle_type: null,
        driver_user_id: null,
        driver_name: null,
        ubicacion_actual: null,
        es_de_tercero: true,
      },
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    const vehiculo = await screen.findByText('Vehículo por asignar');
    expect(vehiculo).toBeInTheDocument();
    expect(vehiculo).not.toHaveTextContent('—');
    expect(screen.queryByText(/tercero/i)).not.toBeInTheDocument();
  });

  it('asignado con patente → muestra la patente, no «por asignar»', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      trip_request: {
        ...tripBase,
        status: 'asignado',
        acciones_permitidas: { editar_datos_libres: true, anular: false, cancelar: true },
      },
      events: [],
      assignment: {
        id: 'a1',
        status: 'asignado',
        agreed_price_clp: 1000,
        accepted_at: '2026-05-10T11:00:00Z',
        picked_up_at: null,
        delivered_at: null,
        cancelled_at: null,
        empresa_id: 'e2',
        empresa_legal_name: 'Transportes Sur',
        vehicle_id: 'v1',
        vehicle_plate: 'ABCD12',
        vehicle_type: 'camion_mediano',
        driver_user_id: null,
        driver_name: null,
        ubicacion_actual: null,
      },
      metrics: null,
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasDetalleRoute />);
    expect(await screen.findByText('ABCD12')).toBeInTheDocument();
    expect(screen.queryByText('Vehículo por asignar')).not.toBeInTheDocument();
  });
});

// editar-anular-cargas §9: edición total antes del match.
describe('CargasEditarRoute', () => {
  const futuro = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const detalle = (status: string, extra: Record<string, unknown> = {}) => ({
    trip_request: {
      id: 'trip-1',
      tracking_code: 'BST-777',
      status,
      origin_address_raw: 'Av. Apoquindo 4500, Las Condes',
      origin_region_code: 'XIII',
      origin_comuna_code: null,
      destination_address_raw: 'Av. Libertad 100, Viña del Mar',
      destination_region_code: 'V',
      destination_comuna_code: null,
      cargo_type: 'carga_seca',
      cargo_weight_kg: 1000,
      cargo_volume_m3: null,
      cargo_description: null,
      pickup_window_start: futuro(24),
      pickup_window_end: futuro(27),
      proposed_price_clp: null,
      modalidad_carga: 'spot',
      created_at: '2026-11-01T00:00:00Z',
      notes: null,
      reference: null,
      consignee: { name: null, phone_e164: null, email: null },
      acciones_permitidas: { editar: true, editar_datos_libres: true },
      ofertas_pendientes: 3,
      ...extra,
    },
    events: [],
    assignment: null,
    metrics: null,
  });

  it('formDesdeDetalle precarga el formulario y cambiaAlgoMaterial distingue notas de peso', () => {
    const f = formDesdeDetalle(detalle('ofertas_enviadas').trip_request as never);
    expect(f).toMatchObject({
      origin_address_raw: 'Av. Apoquindo 4500, Las Condes',
      cargo_weight_kg: '1000',
      modalidad_carga: 'spot',
    });
    expect(cambiaAlgoMaterial(f, { ...f, notes: 'Andén 4' })).toBe(false);
    expect(cambiaAlgoMaterial(f, { ...f, cargo_weight_kg: '2500' })).toBe(true);
  });

  it('mensajeErrorEdicion explica el 409 de una carga que ya tiene transportista', () => {
    expect(mensajeErrorEdicion(new ApiError(409, 'trip_not_editable', null))).toMatch(
      /ya tiene transportista/,
    );
    expect(mensajeErrorEdicion(new ApiError(409, 'trip_busy', null))).toMatch(/unos segundos/);
  });

  it('con ofertas vivas, un cambio material pide confirmación antes de guardar', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(detalle('ofertas_enviadas'));
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasEditarRoute />);
    const peso = await screen.findByLabelText(/Peso/);
    fireEvent.change(peso, { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(
      await screen.findByText(/Hay 3 transportistas evaluando esta carga/),
    ).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sí, guardar cambios' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/trip-requests-v2/trip-1',
        expect.objectContaining({ cargo: expect.objectContaining({ weight_kg: 2500 }) }),
      ),
    );
  });

  it('solo notas: guarda sin preguntar', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(detalle('ofertas_enviadas'));
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasEditarRoute />);
    fireEvent.change(await screen.findByLabelText(/Notas para el transportista/), {
      target: { value: 'Andén 4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/trip-requests-v2/trip-1',
        expect.objectContaining({ notes: 'Andén 4' }),
      ),
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('una carga que ya no se edita no muestra el formulario', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      detalle('asignado', { acciones_permitidas: { editar: false, editar_datos_libres: true } }),
    );
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    wrap(<CargasEditarRoute />);
    expect(await screen.findByText(/ya no se edita directamente/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });
});
