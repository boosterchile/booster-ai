import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import type { CumplimientoResponse } from '../lib/subir-documento.js';

/**
 * `/app/flota/documentos/subir` (`.specs/frente7-flota-diaria` §1, criterios
 * 1 y 3): llega con el camión y el tipo puestos, exige la fecha, guarda con
 * `POST /documentos/...`, invalida las cifras y vuelve a Documentos de Flota.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

const CAMION = '11111111-1111-4111-8111-111111111111';
const CONDUCTOR = '22222222-2222-4222-8222-222222222222';

let me: MeOnboarded;
let busqueda: Record<string, string> = {};
const navegar = vi.fn(async () => undefined);

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: unknown) => ReactNode }) =>
    children({ kind: 'onboarded', me }),
}));
vi.mock('../components/Layout.js', () => ({
  Layout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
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
  useNavigate: () => navegar,
  useSearch: () => busqueda,
}));

const get = vi.fn();
const post = vi.fn();
vi.mock('../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return { ...actual, api: { ...actual.api, get, post } };
});

const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { SubirDocumentoRoute } = await import('./subir-documento.js');

function makeMe(role = 'dueno'): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u1', email: 'jefa@x.cl', full_name: 'Jefa', rut: '11111111-1' },
    memberships: [],
    active_membership: {
      id: 'm1',
      role,
      status: 'activa',
      empresa: {
        id: 'e1',
        legal_name: 'Transportes X',
        is_transportista: true,
        is_generador_carga: false,
        recibe_ofertas_carga: true,
        status: 'activa',
      },
    },
  } as unknown as MeOnboarded;
}

const PENDIENTES: CumplimientoResponse = {
  resumen: { vencidos: 1, por_vencer_30d: 0, faltantes: 2, incompletos: 0, total_pendientes: 3 },
  vehiculos: [
    {
      vehiculo_id: CAMION,
      plate: 'BKTR42',
      tipo: 'permiso_circulacion',
      estado: 'faltante',
      fecha_vencimiento: null,
    },
    {
      vehiculo_id: CAMION,
      plate: 'BKTR42',
      tipo: 'revision_tecnica',
      estado: 'faltante',
      fecha_vencimiento: null,
    },
  ],
  conductores: [
    {
      conductor_id: CONDUCTOR,
      full_name: 'Luis Araya',
      rut: '12345678-5',
      tipo: 'licencia_conducir',
      estado: 'vencido',
      fecha_vencimiento: '2020-03-01',
    },
  ],
};

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidar = vi.spyOn(qc, 'invalidateQueries');
  render(
    <QueryClientProvider client={qc}>
      <SubirDocumentoRoute />
    </QueryClientProvider>,
  );
  return { invalidar };
}

beforeEach(() => {
  me = makeMe();
  busqueda = { de: 'vehiculo', id: CAMION, tipo: 'permiso_circulacion' };
  get.mockReset();
  get.mockResolvedValue(PENDIENTES);
  post.mockReset();
  post.mockResolvedValue({ documento: { id: 'd1' } });
  navegar.mockClear();
});

describe('/app/flota/documentos/subir', () => {
  it('nombra el documento y el camión, con el tipo ya elegido y sus otros pendientes al lado', async () => {
    montar();
    expect(
      await screen.findByRole('heading', {
        name: /^Sube el permiso de circulación de BKTR42\s?\.$/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('subir-documento-tipo')).toHaveValue('permiso_circulacion');
    const propios = within(screen.getByRole('region', { name: 'Pendientes de este camión' }));
    expect(propios.getByText('Permiso de circulación')).toBeInTheDocument();
    expect(propios.getByText('Revisión técnica')).toBeInTheDocument();
    expect(screen.getByTestId('subir-documento-quedan')).toHaveTextContent(
      'Después de este quedan 2 pendientes en la flota.',
    );
  });

  it('sin fecha de vencimiento no guarda y dice por qué', async () => {
    montar();
    await screen.findByRole('heading', { name: /BKTR42/ });
    await userEvent.click(screen.getByTestId('subir-documento-guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('Pon la fecha de vencimiento');
    expect(post).not.toHaveBeenCalled();
  });

  it('guarda con la fecha, invalida las cifras y vuelve a Documentos de Flota', async () => {
    const { invalidar } = montar();
    await screen.findByRole('heading', { name: /BKTR42/ });
    await userEvent.type(screen.getByTestId('subir-documento-vence'), '2027-03-31');
    await userEvent.click(screen.getByTestId('subir-documento-guardar'));

    await waitFor(() => expect(navegar).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      `/documentos/vehiculo/${CAMION}`,
      { tipo: 'permiso_circulacion', fecha_vencimiento: '2027-03-31' },
      expect.anything(),
    );
    // Sin filtro: todas las pantallas con la cifra vuelven a pedirla.
    expect(invalidar).toHaveBeenCalledWith();
    expect(navegar).toHaveBeenCalledWith({ to: '/app/flota', search: { vista: 'documentos' } });
  });

  it('para un conductor usa su ruta y manda el enlace al archivo si se escribió', async () => {
    busqueda = { de: 'conductor', id: CONDUCTOR, tipo: 'licencia_conducir' };
    montar();
    expect(
      await screen.findByRole('heading', {
        name: /^Sube la licencia de conducir de Luis Araya\s?\.$/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('subir-documento-quedan')).toHaveTextContent(
      'Después de este quedan 2 pendientes en la flota.',
    );
    await userEvent.type(screen.getByTestId('subir-documento-vence'), '2031-06-01');
    await userEvent.type(
      screen.getByLabelText('Enlace al archivo (opcional)'),
      'https://archivos.example/licencia.pdf',
    );
    await userEvent.click(screen.getByTestId('subir-documento-guardar'));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      `/documentos/conductor/${CONDUCTOR}`,
      {
        tipo: 'licencia_conducir',
        fecha_vencimiento: '2031-06-01',
        archivo_url: 'https://archivos.example/licencia.pdf',
      },
      expect.anything(),
    );
  });

  it('si el API rechaza, muestra el error y se queda en la pantalla', async () => {
    post.mockRejectedValue(new Error('No se pudo guardar'));
    montar();
    await screen.findByRole('heading', { name: /BKTR42/ });
    await userEvent.type(screen.getByTestId('subir-documento-vence'), '2027-03-31');
    await userEvent.click(screen.getByTestId('subir-documento-guardar'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar');
    expect(navegar).not.toHaveBeenCalled();
  });

  it('un tipo que no estaba pendiente no promete bajar la cifra', async () => {
    busqueda = { de: 'vehiculo', id: CAMION, tipo: 'soap' };
    montar();
    await screen.findByRole('heading', { name: /^Sube el SOAP de BKTR42\s?\.$/ });
    expect(screen.getByTestId('subir-documento-quedan')).toHaveTextContent(
      'Ahora quedan 3 pendientes en la flota.',
    );
  });

  it('un rol que no gestiona la flota no ve el formulario', () => {
    me = makeMe('conductor');
    montar();
    expect(screen.getByText(/Tu rol no puede subir documentos/)).toBeInTheDocument();
    expect(screen.queryByTestId('subir-documento-formulario')).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('sin camión ni conductor en la dirección, manda a la lista de pendientes', () => {
    busqueda = {};
    montar();
    expect(screen.getByText(/Elige el documento que quieres subir/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Documentos de la flota/ })).toHaveAttribute(
      'href',
      '/app/flota?vista=documentos',
    );
  });
});
