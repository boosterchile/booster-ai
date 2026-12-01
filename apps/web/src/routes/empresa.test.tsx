import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import { ApiError, api } from '../lib/api-client.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

let providedContext: { kind: string; me?: MeOnboarded } = { kind: 'unmanaged' };
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: unknown) => ReactNode }) =>
    children(providedContext),
}));

vi.mock('../components/Layout.js', () => ({
  Layout: ({ children, title }: { children: ReactNode; title?: string }) => (
    <main data-testid="layout" data-title={title}>
      {children}
    </main>
  ),
}));

// Las secciones tienen sus propias pruebas (`equipo.test`, `zonas.test`).
vi.mock('./equipo.js', () => ({
  SeccionEquipo: () => <section data-testid="seccion-equipo" />,
}));
vi.mock('./zonas.js', () => ({
  TarjetaZonas: () => <section data-testid="tarjeta-zonas" />,
}));

// El dato de retornos se fija por prueba; las piezas son las reales.
let retornosDelMes: unknown;
vi.mock('../components/retornos/RetornosDelMes.js', async (original) => ({
  ...(await original<typeof import('../components/retornos/RetornosDelMes.js')>()),
  useRetornosDelMes: () => retornosDelMes,
}));

const RETORNOS = {
  mes: '2026-11',
  viajes_entregados: 12,
  retornos: { con_carga: 4, vacios: 7, por_resolver: 1 },
  km_vacios: 1840,
  km_evitados: 310,
  km_evitados_spot: 120,
  ventana_horas: 48,
};

const { EmpresaRoute } = await import('./empresa.js');

function makeMe(
  over: { role?: string; empresa?: boolean; transportista?: boolean } = {},
): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u1', email: 'jefe@x.cl', full_name: 'Jefa', rut: '11111111-1' },
    memberships: [],
    active_membership: {
      role: over.role ?? 'dueno',
      empresa:
        over.empresa === false
          ? null
          : {
              id: 'e1',
              legal_name: 'Transportes X',
              is_transportista: over.transportista ?? true,
              is_generador_carga: true,
            },
    },
  } as unknown as MeOnboarded;
}

beforeEach(() => {
  vi.clearAllMocks();
  retornosDelMes = undefined;
  providedContext = { kind: 'onboarded', me: makeMe() };
});

describe('/app/empresa', () => {
  it('carga el flag real y el switch refleja el valor del servidor', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: false,
    });

    render(<EmpresaRoute />);

    expect(await screen.findByRole('switch', { name: /Mide la huella/i })).not.toBeChecked();
    expect(api.get).toHaveBeenCalledWith('/me/empresa');
    expect(screen.getByText(/recorrido real/i)).toBeInTheDocument();
  });

  it('toggle ON llama PATCH y confirma con el valor persistido', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: false,
    });
    const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({
      ok: true,
      id: 'e1',
      carbon_measurement_enabled: true,
      carbon_measurement_enabled_anterior: false,
      unchanged: false,
    });

    render(<EmpresaRoute />);
    const sw = await screen.findByRole('switch', { name: /Mide la huella/i });
    fireEvent.click(sw);

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/me/empresa', { carbon_measurement_enabled: true });
    });
    expect(await screen.findByRole('status')).toHaveTextContent(/vamos a medir la huella/i);
    expect(sw).toBeChecked();
  });

  it('si el PATCH falla, el switch no queda en un estado inventado', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: false,
    });
    vi.spyOn(api, 'patch').mockRejectedValue(
      new ApiError(500, 'internal_server_error', {}, 'boom'),
    );

    render(<EmpresaRoute />);
    const sw = await screen.findByRole('switch', { name: /Mide la huella/i });
    fireEvent.click(sw);

    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo guardar/i);
    expect(sw).not.toBeChecked();
  });

  it('el transportista ve cómo se detectan las desviaciones, sin umbrales que configurar', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: false,
      umbral_robo_golpe_l: null,
      umbral_robo_hormiga_l: 12,
    });
    const patchSpy = vi.spyOn(api, 'patch');

    render(<EmpresaRoute />);
    const seccion = within(
      await screen.findByRole('region', { name: 'Desviaciones de combustible' }),
    );
    expect(seccion.getByText(/solo cuando el balance lo confirma/)).toBeInTheDocument();
    expect(seccion.getByText(/Registra las cargas de combustible/)).toBeInTheDocument();
    expect(seccion.getByRole('link', { name: 'Ir a los vehículos' })).toHaveAttribute(
      'href',
      '/app/vehiculos',
    );
    expect(screen.queryByLabelText('Umbral de golpe único')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar umbrales' })).not.toBeInTheDocument();
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('un generador puro no ve la sección de combustible', async () => {
    providedContext = { kind: 'onboarded', me: makeMe({ transportista: false }) };
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: false,
      umbral_robo_golpe_l: null,
      umbral_robo_hormiga_l: null,
    });
    render(<EmpresaRoute />);
    expect(await screen.findByRole('switch', { name: /Mide la huella/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Desviaciones de combustible' }),
    ).not.toBeInTheDocument();
  });

  it('servicio completo: Booster Fleet y Booster Spot contratados', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    expect(screen.getByTestId('servicio-fleet')).toHaveTextContent('Contratado');
    // D2: Dispositivos ya no está en el menú; quien administra llega desde aquí.
    expect(screen.getByTestId('empresa-dispositivos')).toHaveAttribute(
      'href',
      '/app/admin/dispositivos',
    );
    expect(screen.getByTestId('servicio-spot')).toHaveAttribute('data-contratado', 'true');
    expect(screen.queryByText(/Escríbenos para sumarlo/)).not.toBeInTheDocument();
  });

  it('Booster Fleet solo: Booster Spot aparece como invitación', async () => {
    const me = makeMe();
    const empresa = me.active_membership?.empresa;
    if (!empresa) {
      throw new Error('el fixture trae empresa');
    }
    empresa.is_generador_carga = false;
    empresa.recibe_ofertas_carga = false;
    providedContext = { kind: 'onboarded', me };
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    const spot = screen.getByTestId('servicio-spot');
    expect(spot).toHaveAttribute('data-contratado', 'false');
    expect(within(spot).getByRole('link', { name: /Escríbenos para sumarlo/ })).toBeInTheDocument();
    expect(screen.getByTestId('servicio-fleet')).toHaveAttribute('data-contratado', 'true');
  });

  it('Booster Fleet solo con retornos vacíos: la invitación trae el dato de la empresa', async () => {
    const me = makeMe();
    const empresa = me.active_membership?.empresa;
    if (!empresa) {
      throw new Error('el fixture trae empresa');
    }
    empresa.is_generador_carga = false;
    empresa.recibe_ofertas_carga = false;
    providedContext = { kind: 'onboarded', me };
    retornosDelMes = RETORNOS;
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    const spot = screen.getByTestId('servicio-spot');
    expect(within(spot).getByTestId('retornos-invitacion')).toHaveTextContent(
      'Según los viajes registrados en Booster, tus camiones volvieron vacíos 7 veces este mes',
    );
    expect(within(spot).getByTestId('retornos-km-vacios')).toHaveTextContent('unos 1.840 km');
    expect(within(spot).getByTestId('retornos-invitacion')).toHaveTextContent('Estimado');
    expect(within(spot).getByRole('link', { name: /Escríbenos para sumarlo/ })).toBeInTheDocument();
    expect(within(spot).queryByTestId('retornos-con-carga')).toBeNull();
  });

  it('Booster Fleet solo sin retornos vacíos: la invitación de siempre, sin cifra', async () => {
    const me = makeMe();
    const empresa = me.active_membership?.empresa;
    if (!empresa) {
      throw new Error('el fixture trae empresa');
    }
    empresa.is_generador_carga = false;
    empresa.recibe_ofertas_carga = false;
    providedContext = { kind: 'onboarded', me };
    retornosDelMes = {
      ...RETORNOS,
      viajes_entregados: 0,
      retornos: { con_carga: 0, vacios: 0, por_resolver: 0 },
      km_vacios: 0,
    };
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    const spot = screen.getByTestId('servicio-spot');
    expect(within(spot).queryByTestId('retornos-invitacion')).toBeNull();
    expect(spot).not.toHaveTextContent(/0 veces/);
    expect(within(spot).getByRole('link', { name: /Escríbenos para sumarlo/ })).toBeInTheDocument();
  });

  it('servicio completo con retornos con carga: los muestra en Booster Spot', async () => {
    retornosDelMes = RETORNOS;
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    const spot = screen.getByTestId('servicio-spot');
    expect(within(spot).getByTestId('retornos-con-carga')).toHaveTextContent(
      'Este mes 4 de tus viajes fueron retornos con carga',
    );
    expect(within(spot).getByTestId('retornos-km-evitados')).toHaveTextContent('unos 310 km');
    expect(within(spot).queryByTestId('retornos-invitacion')).toBeNull();
  });

  it('generadora pura: solo Booster Spot', async () => {
    providedContext = { kind: 'onboarded', me: makeMe({ transportista: false }) };
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    expect(screen.queryByTestId('servicio-fleet')).not.toBeInTheDocument();
    expect(screen.getByTestId('servicio-spot')).toHaveAttribute('data-contratado', 'true');
  });

  it('incluye las zonas y el equipo en la misma pantalla', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 'e1',
      legal_name: 'Transportes X',
      carbon_measurement_enabled: true,
    });
    render(<EmpresaRoute />);
    await screen.findByRole('switch', { name: /Mide la huella/i });
    expect(screen.getByTestId('tarjeta-zonas')).toBeInTheDocument();
    expect(screen.getByTestId('seccion-equipo')).toBeInTheDocument();
  });

  it('despachador no gestiona el opt-in', async () => {
    providedContext = { kind: 'onboarded', me: makeMe({ role: 'despachador' }) };
    const getSpy = vi.spyOn(api, 'get');
    render(<EmpresaRoute />);
    expect(await screen.findByText(/Solo el dueño o un administrador/i)).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
  });
});
