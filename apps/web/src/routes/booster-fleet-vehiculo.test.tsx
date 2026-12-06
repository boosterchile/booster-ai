import type { PanelBoosterFleet } from '@booster-ai/shared-schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { posicionEnVentana, tramosDeNivel } from '../components/booster-fleet/semana-vehiculo.js';
import type { MeResponse } from '../hooks/use-me.js';
import { ApiError, api } from '../lib/api-client.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Ctx = { kind: 'onboarded'; me: MeOnboarded } | { kind: 'unmanaged' };
let providedContext: Ctx = { kind: 'unmanaged' };
let idDeRuta = '11111111-1111-4111-8111-111111111111';

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: Ctx) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
    search,
    ...props
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
  }) => {
    const ruta = Object.entries(params ?? {}).reduce(
      (acumulado, [clave, valor]) => acumulado.replace(`$${clave}`, valor),
      to,
    );
    const consulta = new URLSearchParams(search ?? {}).toString();
    return (
      <a href={consulta ? `${ruta}?${consulta}` : ruta} {...props}>
        {children}
      </a>
    );
  },
  useParams: () => ({ id: idDeRuta }),
}));

vi.mock('../components/Layout.js', () => ({
  Layout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('../components/map/EventoCombustibleMap.js', () => ({
  EventoCombustibleMap: ({ latitude, longitude }: { latitude: number; longitude: number }) => (
    <div data-testid="mapa-evento">
      {latitude},{longitude}
    </div>
  ),
}));

const { DetalleFlotaVehiculo } = await import('./booster-fleet-vehiculo.js');
const { puedeVerBoosterFleet } = await import('../components/booster-fleet/use-panel.js');

const abrirConfig = vi.fn();

/**
 * La sección de Booster Fleet de la ficha del camión. La ficha la monta solo
 * para quien ve el panel de flota; aquí se repite esa condición.
 */
function BoosterFleetVehiculoRoute() {
  return providedContext.kind === 'onboarded' && puedeVerBoosterFleet(providedContext.me) ? (
    <DetalleFlotaVehiculo vehiculoId={idDeRuta} onAbrirConfig={abrirConfig} />
  ) : null;
}

const VEHICULO = '11111111-1111-4111-8111-111111111111';
const OTRO = '22222222-2222-4222-8222-222222222222';
const DESDE = '2026-11-10T15:00:00.000Z';
const HASTA = '2026-11-17T15:00:00.000Z';

function me(rol: 'dueno' | 'despachador' = 'dueno'): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u', full_name: 'Dueño' } as MeOnboarded['user'],
    memberships: [],
    active_membership: {
      id: 'm',
      role: rol,
      status: 'activa',
      joined_at: null,
      empresa: {
        id: 'e',
        legal_name: 'Transportes Demo',
        rut: '76.123.456-7',
        is_generador_carga: false,
        is_transportista: true,
        status: 'activa',
      },
    },
  } as MeOnboarded;
}

function panel(): PanelBoosterFleet {
  return {
    solicitudes_booster_abiertas: [],
    configuracion: {
      slug: 'booster-fleet',
      nombre: 'Booster Fleet',
      servicio: 'gestion_de_flota',
      audiencia: 'dueno_transportista',
      ventana_combustible_dias: 7,
    },
    combustible: {
      desde: DESDE,
      hasta: HASTA,
      truncado: false,
      litros: 412,
      km: 1067,
      litros_por_100_km: 38.6,
      con_alerta: 1,
      vehiculos: [
        {
          vehiculo_id: VEHICULO,
          patente: 'AAAA11',
          senal: 'posible_robo',
          litros: 412,
          km: 1067,
          litros_por_100_km: 38.6,
          alertas: ['golpe'],
          desviacion: {
            trayecto_id: 'trayecto-2',
            inicio: '2026-11-12T21:00:00.000Z',
            fin: '2026-11-13T10:00:00.000Z',
            tipo: 'golpe',
            desde: '2026-11-13T06:12:00.000Z',
            hasta: '2026-11-13T06:16:00.000Z',
            litros: 62,
            lat: -34.98,
            lon: -71.23,
            total: 1,
          },
        },
        {
          vehiculo_id: OTRO,
          patente: 'BBBB22',
          senal: 'en_orden',
          litros: 300,
          km: 1000,
          litros_por_100_km: 30,
          alertas: [],
        },
      ],
    },
    documental: {
      vehiculos_al_dia: 1,
      vehiculos_con_hallazgo: 1,
      conductores_al_dia: 0,
      conductores_con_hallazgo: 0,
      vehiculos: [
        {
          vehiculo_id: VEHICULO,
          patente: 'AAAA11',
          al_dia: false,
          estado: 'vencido',
          documentos: [
            {
              tipo: 'revision_tecnica',
              estado: 'vencido',
              fecha_vencimiento: '2026-11-02',
              archivo: true,
            },
            { tipo: 'soap', estado: 'vigente', fecha_vencimiento: '2027-03-31', archivo: true },
          ],
        },
      ],
      conductores: [],
    },
    mantenciones: {
      vencidas: 0,
      proximas: 0,
      programadas: 0,
      truncadas: false,
      en_taller: [],
      items: [],
    },
  };
}

function trayectos() {
  return {
    trayectos: [
      {
        id: 'trayecto-2',
        inicio: '2026-11-12T21:00:00.000Z',
        fin: '2026-11-13T10:00:00.000Z',
        distancia_km: 196,
        litros_iniciales: 360,
        litros_finales: 108,
        litros_consumidos: 88,
        litros_por_100_km: 44.9,
        nivel_pct_inicial: 90,
        nivel_pct_final: 27,
        posible_robo_combustible: true,
        posible_robo_hormiga: false,
        evento_desde: '2026-11-13T06:12:00.000Z',
        evento_hasta: '2026-11-13T06:16:00.000Z',
        evento_litros: 62,
      },
      {
        id: 'trayecto-1',
        inicio: '2026-11-10T16:00:00.000Z',
        fin: '2026-11-10T20:00:00.000Z',
        distancia_km: 255,
        litros_iniciales: 328,
        litros_finales: 232,
        litros_consumidos: 96,
        litros_por_100_km: 37.6,
        nivel_pct_inicial: 82,
        nivel_pct_final: 58,
        posible_robo_combustible: false,
      },
    ],
  };
}

function entrar(
  datos: PanelBoosterFleet = panel(),
  lista: unknown = trayectos(),
  sinDato: unknown = { trayectos: [] },
  desviaciones: unknown = { desviaciones: [] },
) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.endsWith('/desviaciones')) {
      if (desviaciones instanceof Error) {
        throw desviaciones;
      }
      return desviaciones as never;
    }
    if (url.startsWith('/trayectos-teltonika')) {
      return (url.includes('combustible=sin_dato') ? sinDato : lista) as never;
    }
    return datos as never;
  });
  providedContext = { kind: 'onboarded', me: me() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const vista = render(
    <QueryClientProvider client={client}>
      <BoosterFleetVehiculoRoute />
    </QueryClientProvider>,
  );
  return { ...vista, get };
}

beforeEach(() => {
  vi.clearAllMocks();
  providedContext = { kind: 'unmanaged' };
  idDeRuta = VEHICULO;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sección de Booster Fleet en la ficha del camión', () => {
  it('sin sesión no muestra nada y un despachador no ve el detalle', () => {
    const client = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <BoosterFleetVehiculoRoute />
      </QueryClientProvider>,
    );
    expect(screen.queryByText('Booster Fleet')).not.toBeInTheDocument();
    const get = vi.spyOn(api, 'get');
    providedContext = { kind: 'onboarded', me: me('despachador') };
    rerender(
      <QueryClientProvider client={client}>
        <BoosterFleetVehiculoRoute />
      </QueryClientProvider>,
    );
    // La ficha no monta esta sección para quien no ve el panel de flota.
    expect(screen.queryByTestId('ficha-flota')).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('la desviación muestra fecha, hora, litros, coordenadas y el mapa', async () => {
    const { container, get } = entrar();
    expect(
      await screen.findByRole('heading', { name: 'Desviación de combustible por analizar' }),
    ).toBeInTheDocument();
    // Es una sección de la ficha: la patente y el título de página los pone la ficha.
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Combustible, documentos y mantención' }),
    ).toBeInTheDocument();
    const bloque = within(
      screen.getByRole('region', { name: 'Desviación de combustible por analizar' }),
    );
    expect(bloque.getByText('vie 13 nov')).toBeInTheDocument();
    expect(bloque.getByText('03:12 a 03:16')).toBeInTheDocument();
    expect(bloque.getByText('-34.9800, -71.2300')).toBeInTheDocument();
    expect(bloque.getByText('62,0 L')).toBeInTheDocument();
    expect(screen.getByTestId('mapa-evento')).toHaveTextContent('-34.98,-71.23');
    expect(screen.getByRole('link', { name: 'Ver trayectos' })).toHaveAttribute(
      'href',
      `/app/vehiculos/${VEHICULO}/trayectos`,
    );
    expect(screen.getByText(/bajó más de lo que quemó el motor/)).toBeInTheDocument();
    expect(screen.getByText(/puede venir de la vía/)).toBeInTheDocument();
    await screen.findByText('2 trayectos');
    const url = String(get.mock.calls.find((c) => String(c[0]).startsWith('/trayectos'))?.[0]);
    expect(url).toContain(`vehiculo_id=${VEHICULO}`);
    expect(url).toContain(`desde=${encodeURIComponent(DESDE)}`);
    expect(container.textContent ?? '').not.toMatch(/robo/i);
  });

  it('sin coordenadas dice «lugar sin dato» y no muestra un mapa vacío', async () => {
    const datos = panel();
    const desviacion = datos.combustible.vehiculos[0]?.desviacion;
    if (desviacion) {
      desviacion.lat = null;
      desviacion.lon = null;
      desviacion.desde = null;
      desviacion.hasta = null;
      desviacion.litros = null;
      desviacion.total = 2;
    }
    entrar(datos);
    expect(
      await screen.findByRole('heading', { name: 'Desviación de combustible por analizar' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Lugar sin dato')).toBeInTheDocument();
    expect(screen.getByText('Hora sin dato')).toBeInTheDocument();
    expect(screen.getByText('Fecha sin dato')).toBeInTheDocument();
    expect(screen.getByText('Litros sin dato')).toBeInTheDocument();
    expect(screen.getByText(/Hubo 2 desviaciones en 30 días/)).toBeInTheDocument();
    expect(screen.queryByTestId('mapa-evento')).not.toBeInTheDocument();
  });

  it('la pérdida acumulada dice su período y los litros con su margen, sin hora ni lugar', async () => {
    const datos = panel();
    const desviacion = datos.combustible.vehiculos[0]?.desviacion;
    if (desviacion) {
      desviacion.tipo = 'hormiga';
      desviacion.lat = null;
      desviacion.lon = null;
      desviacion.desde = '2026-11-01T03:00:00.000Z';
      desviacion.hasta = '2026-11-13T12:00:00.000Z';
      desviacion.litros = 140;
      desviacion.litros_tolerancia = 52.4;
    }
    entrar(datos);
    const bloque = within(
      await screen.findByRole('region', { name: 'Desviación gradual de combustible por analizar' }),
    );
    expect(bloque.getByText('dom 1 nov a vie 13 nov')).toBeInTheDocument();
    expect(bloque.getByText('140,0 L (± 52,4 L)')).toBeInTheDocument();
    expect(bloque.queryByText('Hora sin dato')).not.toBeInTheDocument();
    expect(bloque.queryByText('Lugar sin dato')).not.toBeInTheDocument();
    expect(bloque.getByText(/perdió más combustible del que quemó el motor/)).toBeInTheDocument();
    expect(screen.queryByTestId('mapa-evento')).not.toBeInTheDocument();
  });

  it('con cargas registradas muestra el balance del mes y dice si falta combustible', async () => {
    const datos = panel();
    const fila = datos.combustible.vehiculos[0];
    if (fila) {
      fila.balance_mes = {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-17T15:00:00.000Z',
        cargado_l: 1200,
        motor_l: 1010,
        cambio_estanque_l: 20,
        faltante_l: 170,
        tolerancia_l: 52.7,
        supera: true,
      };
    }
    entrar(datos);
    const bloque = within(await screen.findByRole('region', { name: 'Balance del mes' }));
    expect(bloque.getByText('dom 1 nov a mar 17 nov')).toBeInTheDocument();
    expect(bloque.getByText('1.200,0 L')).toBeInTheDocument();
    expect(bloque.getByText('1.010,0 L')).toBeInTheDocument();
    expect(bloque.getByText('+20,0 L')).toBeInTheDocument();
    expect(bloque.getByText('170,0 L')).toBeInTheDocument();
    expect(bloque.getByText(/Faltan 170,0 L, más que el margen de ± 52,7 L/)).toBeInTheDocument();
  });

  it('un balance dentro del margen dice que cuadra', async () => {
    const datos = panel();
    const fila = datos.combustible.vehiculos[0];
    if (fila) {
      fila.balance_mes = {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-17T15:00:00.000Z',
        cargado_l: 1000,
        motor_l: 1010,
        cambio_estanque_l: -22,
        faltante_l: 12,
        tolerancia_l: 52.7,
        supera: false,
      };
    }
    entrar(datos);
    const bloque = within(await screen.findByRole('region', { name: 'Balance del mes' }));
    expect(bloque.getByText('−22,0 L')).toBeInTheDocument();
    expect(
      bloque.getByText(/Cuadra: la diferencia cabe en el margen de ± 52,7 L/),
    ).toBeInTheDocument();
    expect(bloque.queryByText(/Faltan/)).not.toBeInTheDocument();
  });

  it('sin cargas del mes invita a registrarlas en la ficha del vehículo', async () => {
    const datos = panel();
    const fila = datos.combustible.vehiculos[0];
    if (fila) {
      fila.registrar_cargas = true;
    }
    entrar(datos);
    const bloque = within(await screen.findByRole('region', { name: 'Balance del mes' }));
    expect(
      bloque.getByText(/Registra las cargas de combustible de este camión/),
    ).toBeInTheDocument();
    expect(bloque.getByRole('link', { name: 'Registrar cargas' })).toHaveAttribute(
      'href',
      `/app/vehiculos/${VEHICULO}`,
    );
  });

  it('sin balance ni invitación no muestra la sección', async () => {
    entrar();
    await screen.findByRole('heading', { name: 'La semana de AAAA11' });
    expect(screen.queryByRole('region', { name: 'Balance del mes' })).not.toBeInTheDocument();
  });

  it('con sensor de nivel muestra el consumo entre cargas de 30 días, no el de la semana', async () => {
    const datos = panel();
    const fila = datos.combustible.vehiculos[0];
    if (fila) {
      fila.litros = null;
      fila.km = null;
      fila.litros_por_100_km = 43;
      fila.consumo_nivel = { km: 3000, litros: 1290, litros_por_100_km: 43, dias: 30 };
    }
    entrar(datos);
    const bloque = within(await screen.findByRole('region', { name: 'Combustible entre cargas' }));
    expect(bloque.getByText('1.290,0 L')).toBeInTheDocument();
    expect(bloque.getByText('3.000,0 km')).toBeInTheDocument();
    expect(bloque.getByText('43,0 L/100 km')).toBeInTheDocument();
    expect(bloque.getByText(/últimos 30 días/)).toBeInTheDocument();
    expect(bloque.getByText(/se mide entre cargas/)).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Combustible de la semana' }),
    ).not.toBeInTheDocument();
  });

  it('solo con nivel y sin calibrar muestra el nivel en % y pide cargas, sin litros (D1)', async () => {
    const datos = panel();
    const fila = datos.combustible.vehiculos[0];
    if (fila) {
      fila.senal = 'sin_calibrar';
      fila.litros = null;
      fila.km = null;
      fila.litros_por_100_km = null;
      fila.nivel_sin_calibrar = {
        nivel_pct: 62,
        leido_en: '2026-11-17T14:40:00.000Z',
        cargas_registradas: 1,
        cargas_necesarias: 3,
      };
    }
    entrar(datos);
    const bloque = within(await screen.findByRole('region', { name: 'Nivel del estanque' }));
    expect(bloque.getByText('62,0 %')).toBeInTheDocument();
    expect(bloque.getByText('1 de 3')).toBeInTheDocument();
    expect(bloque.getByText(/hacen falta 3 cargas registradas; faltan 2/)).toBeInTheDocument();
    expect(bloque.getByRole('link', { name: 'Registrar cargas' })).toHaveAttribute(
      'href',
      `/app/vehiculos/${VEHICULO}`,
    );
    expect(bloque.queryByText(/L\/100 km/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Combustible de la semana' }),
    ).not.toBeInTheDocument();
  });

  it('la semana ubica cada trayecto en su día y marca el de la desviación', async () => {
    entrar();
    expect(await screen.findByRole('heading', { name: 'La semana de AAAA11' })).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: /Nivel de estanque en 2 trayectos con lectura/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/03:16 · −62,0 L/)).toBeInTheDocument();
    const filas = screen.getAllByRole('row');
    expect(filas[1]).toHaveTextContent('mar 10 nov, 13:00');
    expect(filas[2]).toHaveTextContent('Desviación · −62,0 L');
    expect(filas[2]).toHaveTextContent('44,9');
  });

  it('un camión sin desviación ni trayectos lo dice y no dibuja nivel', async () => {
    idDeRuta = OTRO;
    entrar(panel(), { trayectos: [] });
    expect(
      await screen.findByRole('heading', { name: 'Combustible, documentos y mantención' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/por analizar/)).not.toBeInTheDocument();
    expect(await screen.findByText('Sin trayectos en la semana.')).toBeInTheDocument();
    expect(screen.getByText('Sin lectura de nivel en la semana.')).toBeInTheDocument();
    expect(screen.getByText('Sin desviaciones en la semana.')).toBeInTheDocument();
    expect(screen.getByText('Sin documentos pendientes.')).toBeInTheDocument();
    expect(screen.getByText('Taller en silencio.')).toBeInTheDocument();
  });

  it('un camión sin dato de combustible igual muestra los trayectos que hizo', async () => {
    idDeRuta = OTRO;
    const { get } = entrar(
      panel(),
      { trayectos: [] },
      {
        trayectos: [
          {
            id: 'trayecto-sin-dato',
            inicio: '2026-11-11T16:00:00.000Z',
            fin: '2026-11-11T18:00:00.000Z',
            distancia_km: 178,
            litros_iniciales: null,
            litros_finales: null,
            posible_robo_combustible: false,
          },
        ],
      },
    );
    expect(await screen.findByText('1 trayecto')).toBeInTheDocument();
    expect(screen.queryByText('Sin trayectos en la semana.')).not.toBeInTheDocument();
    const fila = screen.getAllByRole('row')[1];
    expect(fila).toHaveTextContent('mié 11 nov, 13:00');
    expect(fila).toHaveTextContent('178,0');
    const pedidas = get.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/trayectos'));
    expect(pedidas).toHaveLength(2);
    expect(pedidas.filter((u) => u.includes('combustible=sin_dato'))).toHaveLength(1);
  });

  it('muestra los documentos pendientes del vehículo y deja programar una inspección', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ mantencion: {} });
    const user = userEvent.setup();
    entrar();
    expect(await screen.findByText('Revisión técnica')).toBeInTheDocument();
    expect(screen.getByText(/Vencido · 2 nov/)).toBeInTheDocument();
    expect(screen.queryByText('SOAP')).not.toBeInTheDocument();
    // Los documentos se suben en la configuración de la misma ficha.
    abrirConfig.mockClear();
    await user.click(screen.getByTestId('ficha-subir-documentos'));
    expect(abrirConfig).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Programar inspección' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Programar inspección' });
    const campo = dialogo.querySelector('input[name="titulo"]');
    expect(campo).not.toBeNull();
    await user.type(campo as HTMLInputElement, 'Inspección del estanque');
    await user.click(dialogo.querySelector('button[type="submit"]') as HTMLButtonElement);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      vehiculo_id: VEHICULO,
      titulo: 'Inspección del estanque',
    });
  });

  it('un vehículo que no es de la flota y los errores se dicen', async () => {
    idDeRuta = '99999999-9999-4999-8999-999999999999';
    const { unmount } = entrar();
    expect(await screen.findByText('Este vehículo no está en la flota.')).toBeInTheDocument();
    unmount();

    idDeRuta = VEHICULO;
    entrar(panel(), { no: 'es' });
    expect(
      await screen.findByText('La respuesta de trayectos no tiene la forma esperada.'),
    ).toBeInTheDocument();
  });

  it('si el panel falla, muestra el error', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('falló el panel'));
    providedContext = { kind: 'onboarded', me: me() };
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <BoosterFleetVehiculoRoute />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('falló el panel')).toBeInTheDocument();
  });

  it('descarga el informe de combustible del período con el nombre del camión', async () => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    const getBlob = vi.spyOn(api, 'getBlob').mockResolvedValue(pdf);
    const crear = vi.fn(() => 'blob:informe');
    const revocar = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: crear, revokeObjectURL: revocar }));
    let nombre = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      nombre = this.download;
    });
    entrar();
    await userEvent.click(await screen.findByRole('button', { name: 'Descargar informe' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(getBlob.mock.calls[0]?.[0]).toBe(`/vehiculos/${VEHICULO}/informe-combustible`);
    expect(crear).toHaveBeenCalledWith(pdf);
    expect(nombre).toMatch(/^informe-combustible-.+\.pdf$/);
    expect(revocar).toHaveBeenCalledWith('blob:informe');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('si el informe todavía no está listo o falla, lo dice', async () => {
    const getBlob = vi
      .spyOn(api, 'getBlob')
      .mockRejectedValueOnce(new ApiError(409, 'informe_no_disponible', null))
      .mockRejectedValueOnce(new Error('sin red'));
    entrar();
    const boton = await screen.findByRole('button', { name: 'Descargar informe' });
    await userEvent.click(boton);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El informe de este camión todavía no está listo. Inténtalo de nuevo en una hora.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Descargar informe' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'No se pudo descargar el informe. Inténtalo de nuevo.',
      ),
    );
    expect(getBlob).toHaveBeenCalledTimes(2);
  });

  describe('informe de desviación', () => {
    const ACTUAL = '33333333-3333-4333-8333-333333333333';
    const ANTERIOR = '44444444-4444-4444-8444-444444444444';
    function guardadas(desdeActual: string) {
      return {
        desviaciones: [
          {
            id: ACTUAL,
            desde: desdeActual,
            hasta: '2026-11-13T06:16:00.000Z',
            lat: -33.4,
            lng: -70.6,
            lugar: null,
            baja_puntos: 15,
            faltante_l: 62,
            tolerancia_l: 9.5,
            estado: 'confirmada',
          },
          {
            id: ANTERIOR,
            desde: '2026-10-20T14:05:00.000Z',
            hasta: '2026-10-20T15:10:00.000Z',
            lat: -33.5,
            lng: -70.7,
            lugar: 'Bodega Norte',
            baja_puntos: 12,
            faltante_l: null,
            tolerancia_l: null,
            estado: 'explicada',
          },
        ],
      };
    }
    function conDesviaciones(lista: unknown) {
      const datos = panel();
      const desde = datos.combustible.vehiculos[0]?.desviacion?.desde ?? '';
      return {
        desde,
        ...entrar(
          datos,
          trayectos(),
          { trayectos: [] },
          lista === 'guardadas' ? guardadas(desde) : lista,
        ),
      };
    }

    it('el bloque de la desviación descarga el informe de la desviación guardada', async () => {
      const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
      const getBlob = vi.spyOn(api, 'getBlob').mockResolvedValue(pdf);
      vi.stubGlobal(
        'URL',
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:d'), revokeObjectURL: vi.fn() }),
      );
      let nombre = '';
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        nombre = this.download;
      });
      const { get } = conDesviaciones('guardadas');
      await userEvent.click(
        await screen.findByRole('button', { name: 'Descargar informe de la desviación' }),
      );
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(get.mock.calls.map((c) => c[0])).toContain(`/vehiculos/${VEHICULO}/desviaciones`);
      expect(getBlob.mock.calls[0]?.[0]).toBe(
        `/vehiculos/${VEHICULO}/desviaciones/${ACTUAL}/informe`,
      );
      expect(nombre).toMatch(/^informe-desviacion-.+-2026-11-13\.pdf$/);
    });

    it('lista las desviaciones anteriores, sin repetir la del bloque, y descarga cada una', async () => {
      const getBlob = vi.spyOn(api, 'getBlob').mockResolvedValue(new Blob(['%PDF-1.7']));
      vi.stubGlobal(
        'URL',
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:d'), revokeObjectURL: vi.fn() }),
      );
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      conDesviaciones('guardadas');
      const seccion = await screen.findByRole('region', { name: 'Desviaciones anteriores' });
      const filas = within(seccion).getAllByRole('listitem');
      expect(filas).toHaveLength(1);
      expect(filas[0]).toHaveTextContent('Bodega Norte');
      expect(filas[0]).toHaveTextContent('Explicada');
      expect(filas[0]).toHaveTextContent('Bajó 12 puntos');
      await userEvent.click(within(seccion).getByRole('button', { name: /Descargar informe/ }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(getBlob.mock.calls[0]?.[0]).toBe(
        `/vehiculos/${VEHICULO}/desviaciones/${ANTERIOR}/informe`,
      );
    });

    it('sin desviación guardada no hay botón en el bloque ni lista', async () => {
      conDesviaciones({ desviaciones: [] });
      await screen.findByText('2 trayectos');
      expect(
        screen.queryByRole('button', { name: 'Descargar informe de la desviación' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Desviaciones anteriores' }),
      ).not.toBeInTheDocument();
    });

    it('si la lista falla o no tiene la forma esperada, lo dice y la ficha sigue', async () => {
      conDesviaciones(new Error('sin red'));
      expect(
        await screen.findByText('No se pudieron cargar las desviaciones guardadas.'),
      ).toBeInTheDocument();
      expect(screen.getByText('2 trayectos')).toBeInTheDocument();
    });

    it('si la descarga falla, lo dice', async () => {
      vi.spyOn(api, 'getBlob').mockRejectedValue(
        new ApiError(404, 'desviacion_no_encontrada', null),
      );
      conDesviaciones('guardadas');
      await userEvent.click(
        await screen.findByRole('button', { name: 'Descargar informe de la desviación' }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No se pudo descargar el informe de la desviación. Inténtalo de nuevo.',
      );
    });

    it('con desviaciones guardadas no hay violaciones de accesibilidad', async () => {
      const { container } = conDesviaciones('guardadas');
      await screen.findByRole('region', { name: 'Desviaciones anteriores' });
      expect((await axe(container)).violations).toEqual([]);
    });
  });

  it('el detalle no tiene violaciones de accesibilidad', async () => {
    const { container } = entrar();
    await screen.findByText('2 trayectos');
    const resultado = await axe(container);
    expect(resultado.violations).toEqual([]);
  });
});

describe('eje de tiempo', () => {
  const desde = Date.parse(DESDE);
  const hasta = Date.parse(HASTA);

  it('ubica un instante dentro de la ventana y lo acota a sus bordes', () => {
    expect(posicionEnVentana('2026-11-14T03:00:00.000Z', desde, hasta)).toBe(50);
    expect(posicionEnVentana('2026-11-01T00:00:00.000Z', desde, hasta)).toBe(0);
    expect(posicionEnVentana('2026-12-01T00:00:00.000Z', desde, hasta)).toBe(100);
    expect(posicionEnVentana('no es fecha', desde, hasta)).toBeNull();
    expect(posicionEnVentana(DESDE, hasta, desde)).toBeNull();
  });

  it('dibuja un tramo por trayecto con lectura y no une trayectos', () => {
    const base = { desviacion: false, litros_iniciales: null, litros_finales: null };
    const nivel = tramosDeNivel(
      [
        {
          ...base,
          id: 'a',
          inicio: DESDE,
          fin: '2026-11-11T15:00:00.000Z',
          nivel_pct_inicial: 80,
          nivel_pct_final: 60,
        },
        { ...base, id: 'b', inicio: '2026-11-12T15:00:00.000Z', fin: '2026-11-13T15:00:00.000Z' },
      ],
      desde,
      hasta,
    );
    expect(nivel.unidad).toBe('%');
    expect(nivel.tramos).toHaveLength(1);
    expect(nivel.tramos[0]).toMatchObject({ id: 'a', x1: 0, y1: 20, y2: 40, inicio: 80, fin: 60 });
  });

  it('sin porcentaje usa los litros contra el máximo de la semana', () => {
    const nivel = tramosDeNivel(
      [
        {
          id: 'a',
          inicio: DESDE,
          fin: HASTA,
          litros_iniciales: 400,
          litros_finales: 100,
          desviacion: false,
        },
      ],
      desde,
      hasta,
    );
    expect(nivel).toMatchObject({ unidad: 'L', tope: 400 });
    expect(nivel.tramos[0]).toMatchObject({ y1: 0, y2: 75 });
    expect(tramosDeNivel([], desde, hasta).tramos).toEqual([]);
  });
});
