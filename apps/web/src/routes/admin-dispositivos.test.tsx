import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

/**
 * `.specs/frente7-flota-diaria` §5: la pantalla de dispositivos ya no existe;
 * su dirección lleva a la lista de camiones, donde cada ficha tiene su equipo.
 */
let ctx: { kind: string } = { kind: 'onboarded' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: unknown) => ReactNode }) => children(ctx),
}));
vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to, replace }: { to: string; replace?: boolean }) => (
    <div data-testid="navigate" data-to={to} data-replace={String(replace)} />
  ),
}));

const { AdminDispositivosRoute } = await import('./admin-dispositivos.js');

describe('/app/admin/dispositivos', () => {
  it('lleva a la lista de camiones, sin dejar la dirección anterior en el historial', () => {
    ctx = { kind: 'onboarded' };
    render(<AdminDispositivosRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app/vehiculos');
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-replace', 'true');
  });

  it('sin sesión lista no navega', () => {
    ctx = { kind: 'cargando' };
    render(<AdminDispositivosRoute />);
    expect(screen.queryByTestId('navigate')).not.toBeInTheDocument();
  });
});
