import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
let me: MeOnboarded | null = null;
vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({
    children,
  }: { children: (ctx: { kind: 'onboarded'; me: MeOnboarded }) => ReactNode }) =>
    me ? <>{children({ kind: 'onboarded', me })}</> : null,
}));
vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
}));
vi.mock('../components/primer-viaje/PrimerViaje.js', () => ({
  PrimerViaje: ({ habilitado }: { habilitado: boolean }) => (
    <div data-testid="primer-viaje-montado" data-habilitado={String(habilitado)} />
  ),
}));

let retornosDelMes: unknown;
vi.mock('../components/retornos/RetornosDelMes.js', async (original) => ({
  ...(await original<typeof import('../components/retornos/RetornosDelMes.js')>()),
  useRetornosDelMes: () => retornosDelMes,
}));
// La pantalla Flota tiene sus propias pruebas; aquí solo interesa la invitación.
vi.mock('./flota.js', () => ({
  PantallaFlota: ({ cabecera }: { cabecera?: ReactNode }) => <div>{cabecera}</div>,
}));

const { BoosterFleetRoute, InvitacionSpot } = await import('./booster-fleet.js');

const RETORNOS = {
  mes: '2026-11',
  viajes_entregados: 9,
  retornos: { con_carga: 0, vacios: 7, por_resolver: 2 },
  km_vacios: 1840,
  km_evitados: 0,
  km_evitados_spot: 0,
  ventana_horas: 48,
};

beforeEach(() => {
  retornosDelMes = undefined;
  me = null;
});

function dueno(recibeOfertas: boolean): MeOnboarded {
  return {
    needs_onboarding: false,
    user: { id: 'u', full_name: 'Dueña' } as MeOnboarded['user'],
    memberships: [],
    active_membership: {
      id: 'm',
      role: 'dueno',
      status: 'activa',
      joined_at: null,
      empresa: {
        id: 'e',
        legal_name: 'Transportes Demo',
        rut: '76.123.456-7',
        is_generador_carga: false,
        is_transportista: true,
        recibe_ofertas_carga: recibeOfertas,
        status: 'activa',
      },
    } as MeOnboarded['active_membership'],
  } as MeOnboarded;
}

describe('Inicio de Booster Fleet solo: «Tu primer viaje» (.specs/frente4-alta-primer-viaje §5)', () => {
  it('monta el bloque arriba de la pantalla Flota', () => {
    me = dueno(false);
    render(<BoosterFleetRoute />);
    expect(screen.getByTestId('primer-viaje-montado')).toHaveAttribute('data-habilitado', 'true');
  });

  it('con el servicio completo la dirección lleva a Flota, sin el bloque', () => {
    me = dueno(true);
    render(<BoosterFleetRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app/flota');
    expect(screen.queryByTestId('primer-viaje-montado')).not.toBeInTheDocument();
  });
});

describe('Inicio de Booster Fleet solo: invitación a Booster Spot (.specs/retornos-vacios)', () => {
  it('con retornos vacíos muestra el dato de la empresa y cómo sumar el servicio', () => {
    retornosDelMes = RETORNOS;
    render(<InvitacionSpot />);
    const tarjeta = screen.getByTestId('inicio-invitacion-spot');
    expect(tarjeta).toHaveTextContent('tus camiones volvieron vacíos 7 veces este mes');
    expect(screen.getByTestId('retornos-km-vacios')).toHaveTextContent('unos 1.840 km');
    expect(tarjeta).toHaveTextContent('Estimado');
    expect(screen.getByRole('link', { name: 'Escríbenos para sumarlo' })).toHaveAttribute(
      'href',
      'mailto:ventas@boosterchile.com',
    );
  });

  it('sin retornos vacíos el Inicio queda como estaba: no hay tarjeta ni «0 veces»', () => {
    retornosDelMes = { ...RETORNOS, retornos: { con_carga: 0, vacios: 0, por_resolver: 2 } };
    const { container } = render(<InvitacionSpot />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sin respuesta del API tampoco hay tarjeta', () => {
    const { container } = render(<InvitacionSpot />);
    expect(container).toBeEmptyDOMElement();
  });
});
