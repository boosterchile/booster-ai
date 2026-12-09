import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Ctx = { kind: 'onboarded'; me: MeOnboarded } | { kind: 'unmanaged' };
let providedContext: Ctx = { kind: 'unmanaged' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: Ctx) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a>,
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

const descargarMock = vi.fn();
vi.mock('../lib/cert-download.js', () => ({
  descargarCertificadoDeViaje: descargarMock,
  CertDisabledError: class CertDisabledError extends Error {},
  CertNotIssuedError: class CertNotIssuedError extends Error {},
}));

const { CertificadosRoute } = await import('./certificados.js');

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

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function renderRoute() {
  const Wrapper = makeWrapper();
  return render(
    <Wrapper>
      <CertificadosRoute />
    </Wrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  providedContext = { kind: 'unmanaged' };
});
afterEach(() => {
  vi.restoreAllMocks();
});

const RESUMEN = {
  certificados: 2,
  medidos: 1,
  estimados: 1,
  kgco2e: 425.2,
  ahorro_kgco2e: 0,
  por_presentacion: {
    primario: { certificados: 1, kgco2e: 375.2, ahorro_kgco2e: 0 },
    medido_teltonika: { certificados: 0, kgco2e: 0, ahorro_kgco2e: 0 },
    estimado: { certificados: 1, kgco2e: 50, ahorro_kgco2e: 0 },
  },
};

describe('CertificadosRoute', () => {
  it('no onboarded → no renderiza Layout', () => {
    const { container } = renderRoute();
    expect(container.querySelector('[data-testid="layout"]')).toBeNull();
  });

  it('onboarded pero no shipper → mensaje "para empresas que operan como generador"', () => {
    providedContext = { kind: 'onboarded', me: makeMe(false) };
    renderRoute();
    expect(screen.getByText(/empresas que operan como generador/)).toBeInTheDocument();
  });

  it('shipper + sin certificados → EmptyState', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: { certificados: 0, medidos: 0, estimados: 0, kgco2e: 0, ahorro_kgco2e: 0 },
      certificates: [],
      pagination: { limit: 100, offset: 0, returned: 0 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    await waitFor(() => expect(screen.getByTestId('empty-state')).toBeInTheDocument());
  });

  it('shipper + certificados → renderiza tracking codes', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: RESUMEN,
      certificates: [
        {
          trip_id: 't1',
          tracking_code: 'BST-001',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '50.00',
          distance_km: '100.00',
          precision_method: 'modelado',
          glec_version: 'GLEC v3.0',
          certificate_sha256: 'abc',
          certificate_kms_key_version: '1',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
      ],
      pagination: { limit: 100, offset: 0, returned: 1 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    const tabla = await screen.findByRole('table');
    expect(within(tabla).getByText('BST-001')).toBeInTheDocument();
    // Bajo 640 px el mismo certificado es una tarjeta.
    expect(screen.getByTestId('certificado-tarjeta-BST-001')).toHaveTextContent('BST-001');
  });

  it('muestra la línea de método que entrega el API (ADR-077 §4) junto al kg CO₂e, sin reconstruirla', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: RESUMEN,
      certificates: [
        {
          trip_id: 't1',
          tracking_code: 'BST-001',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '50.00',
          distance_km: '100.00',
          precision_method: 'modelado',
          glec_version: 'GLEC v3.0',
          route_data_source: 'movil_gps',
          coverage_pct: '100.00',
          certification_level: 'secundario_modeled',
          linea_metodo:
            'Distancia medida por GPS del celular del conductor (cobertura 100 %) · Consumo modelado según GLEC v3.0',
          certificate_sha256: 'abc',
          certificate_kms_key_version: '1',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
      ],
      pagination: { limit: 100, offset: 0, returned: 1 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    const tabla = await screen.findByRole('table');
    const linea = within(tabla).getByText(/GPS del celular del conductor \(cobertura 100 %\)/);
    // .specs/defectos-recorrido-2026-12-08 SC5: sin siglas internas para el cliente.
    expect(linea).toHaveAttribute('title', 'Método de cálculo');
    expect(linea).toBeInTheDocument();
    // La fila muestra la línea tal cual llegó: vocabulario cerrado del API.
    expect(linea.closest('tr')?.textContent).not.toMatch(/verificable/i);
  });

  it('click Descargar → invoca descargarCertificadoDeViaje', async () => {
    descargarMock.mockResolvedValueOnce(undefined);
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: RESUMEN,
      certificates: [
        {
          trip_id: 't1',
          tracking_code: 'BST-001',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '50.00',
          distance_km: '100.00',
          precision_method: 'modelado',
          glec_version: 'GLEC v3.0',
          certificate_sha256: 'abc',
          certificate_kms_key_version: '1',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
      ],
      pagination: { limit: 100, offset: 0, returned: 1 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    const tabla = await screen.findByRole('table');
    const btn = within(tabla).getByRole('button', { name: /Descargar/ });
    fireEvent.click(btn);
    await waitFor(() => expect(descargarMock).toHaveBeenCalled());
  });

  it('el total y cada fila llevan su sello; el total no mezcla clases (ADR-091)', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: RESUMEN,
      certificates: [
        {
          trip_id: 't1',
          tracking_code: 'BST-001',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '375.20',
          presentacion: 'primario',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
        {
          trip_id: 't2',
          tracking_code: 'BST-002',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '50.00',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
      ],
      pagination: { limit: 100, offset: 0, returned: 2 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    const total = await screen.findByTestId('certificados-emisiones');
    const lineas = total.querySelectorAll('[data-cifra-huella]');
    expect([...lineas].map((l) => l.getAttribute('data-presentacion'))).toEqual([
      'primario',
      'estimado',
    ]);
    const tabla = screen.getByRole('table');
    expect(within(tabla).getByText('BST-001').closest('tr')).toHaveTextContent(
      '375,2 kg CO₂eMedido',
    );
    // Sin presentación (respuesta vieja) la fila no afirma lo medido.
    expect(within(tabla).getByText('BST-002').closest('tr')).toHaveTextContent(
      '50,0 kg CO₂eEstimado',
    );
    // La tarjeta del teléfono lleva la misma cifra con su sello.
    expect(screen.getByTestId('certificado-tarjeta-BST-001')).toHaveTextContent(
      '375,2 kg CO₂eMedido',
    );
  });

  it('respuesta vieja sin por_presentacion: el total entero va «Estimado»', async () => {
    const { por_presentacion: _sin, ...viejo } = RESUMEN;
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      resumen: viejo,
      certificates: [
        {
          trip_id: 't1',
          tracking_code: 'BST-001',
          origin_address: 'A',
          destination_address: 'B',
          cargo_type: 'carga_seca',
          kg_co2e: '50.00',
          certificate_issued_at: '2026-05-10T10:00:00Z',
        },
      ],
      pagination: { limit: 100, offset: 0, returned: 1 },
    });
    providedContext = { kind: 'onboarded', me: makeMe(true) };
    renderRoute();
    const total = await screen.findByTestId('certificados-emisiones');
    expect(total).toHaveTextContent('425,2 kg CO₂eEstimado');
    expect(total).not.toHaveTextContent('Medido');
  });
});
