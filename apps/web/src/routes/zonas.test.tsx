import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

let providedContext: { kind: string; me?: MeOnboarded } = { kind: 'unmanaged' };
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

vi.mock('../components/ServicioNoActivo.js', () => ({
  ServicioNoActivo: ({ titulo }: { titulo: string }) => (
    <div data-testid="servicio-no-activo">{titulo}</div>
  ),
}));

const { TarjetaZonas } = await import('./zonas.js');

function makeMe(
  over: { role?: string; transportista?: boolean; recibeOfertasCarga?: boolean } = {},
): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u1', email: 'jefe@x.cl', full_name: 'Jefa', rut: '11111111-1' },
    memberships: [],
    active_membership: {
      role: over.role ?? 'dueno',
      empresa: {
        id: 'e1',
        legal_name: 'Transportes X',
        is_transportista: over.transportista ?? true,
        is_generador_carga: false,
        ...(over.recibeOfertasCarga === undefined
          ? {}
          : { recibe_ofertas_carga: over.recibeOfertasCarga }),
      },
    },
  } as unknown as MeOnboarded;
}

const ZONA = {
  id: 'z-1',
  empresa_id: 'e1',
  region_code: 'XIII',
  comuna_codes: null,
  zone_type: 'ambos' as const,
  is_active: true,
  created_at: '2026-09-21T12:00:00.000Z',
  updated_at: '2026-09-21T12:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  providedContext = { kind: 'onboarded', me: makeMe() };
});

function montar() {
  if (!providedContext.me) {
    throw new Error('falta el me del test');
  }
  return render(<TarjetaZonas me={providedContext.me} />);
}

describe('tarjeta de Zonas en Empresa', () => {
  it('lista las zonas activas y deja fuera las inactivas', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      zonas: [ZONA, { ...ZONA, id: 'z-2', region_code: 'V', is_active: false }],
    });
    montar();
    const activas = await screen.findByTestId('zonas-activas');
    expect(activas).toHaveTextContent(/Metropolitana/);
    expect(activas.querySelectorAll('li')).toHaveLength(1);
  });

  it('sin zonas activas avisa que no llegan ofertas', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ zonas: [] });
    montar();
    expect(await screen.findByTestId('zonas-sin-activas')).toHaveTextContent(/no te llega/);
  });

  it('«Cambiar zonas» abre el editor y permite agregar XIII / ambos', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({ zonas: [] });
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ zona: ZONA });

    montar();
    fireEvent.click(await screen.findByTestId('zonas-cambiar'));

    expect(await screen.findByTestId('zona-empty')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith('/me/zonas');

    fireEvent.change(screen.getByTestId('zona-region'), { target: { value: 'XIII' } });
    fireEvent.change(screen.getByTestId('zona-tipo'), { target: { value: 'ambos' } });
    fireEvent.click(screen.getByTestId('zona-agregar'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/me/zonas', {
        region_code: 'XIII',
        zone_type: 'ambos',
      });
    });
  });

  it('en el editor, el interruptor llama PATCH is_active y la tarjeta se actualiza', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({ zonas: [ZONA] });
    const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({
      zona: { ...ZONA, is_active: false },
    });

    montar();
    fireEvent.click(await screen.findByTestId('zonas-cambiar'));
    fireEvent.click(await screen.findByTestId('zona-toggle-z-1'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/me/zonas/z-1', { is_active: false });
    });
    // Tarjeta + editor al abrir, y otra vez cada uno tras el cambio.
    await waitFor(() => expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(4));
  });

  it('empresa sin Booster Spot: no hay tarjeta ni se piden zonas', () => {
    providedContext = { kind: 'onboarded', me: makeMe({ recibeOfertasCarga: false }) };
    const getSpy = vi.spyOn(api, 'get');
    const { container } = montar();
    expect(container).toBeEmptyDOMElement();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('despachador no ve la tarjeta de zonas', () => {
    providedContext = { kind: 'onboarded', me: makeMe({ role: 'despachador' }) };
    const getSpy = vi.spyOn(api, 'get');
    const { container } = montar();
    expect(container).toBeEmptyDOMElement();
    expect(getSpy).not.toHaveBeenCalled();
  });
});
