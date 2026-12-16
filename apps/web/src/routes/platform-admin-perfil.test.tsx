import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

/**
 * `.specs/mfa-admin-plataforma` SC16 — «Mi perfil» del admin de Booster es una
 * pantalla del propio panel: sus datos, sus formas de ingreso y la
 * verificación en dos pasos, dentro del marco del panel.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

let meData: MeResponse | undefined;
let search: Record<string, unknown> = {};

vi.mock('../hooks/use-me.js', () => ({
  useMe: () => ({ data: meData }),
}));

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({
    children,
    meRequirement,
  }: { children: () => ReactNode; meRequirement: string }) => (
    <div data-testid="protected" data-me-requirement={meRequirement}>
      {children()}
    </div>
  ),
}));

vi.mock('../components/admin/PlatformAdminFrame.js', () => ({
  PlatformAdminFrame: ({
    children,
    volver,
  }: { children: ReactNode; volver: { to: string; label: string } }) => (
    <div data-testid="frame" data-volver={volver.to}>
      {children}
    </div>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  useSearch: () => search,
}));

vi.mock('../components/profile/ProfileForm.js', () => ({
  ProfileForm: (props: { initial: { full_name: string } }) => (
    <div data-testid="profile-form" data-name={props.initial.full_name} />
  ),
}));

vi.mock('../components/profile/AuthProvidersSection.js', () => ({
  AuthProvidersSection: () => <div data-testid="auth-providers" />,
}));

vi.mock('../components/profile/TwoFactorSection.js', () => ({
  TwoFactorSection: (props: { mfaRequerido?: boolean }) => (
    <div data-testid="two-factor" data-mfa-requerido={String(props.mfaRequerido ?? false)} />
  ),
}));

const { PlatformAdminPerfilRoute } = await import('./platform-admin-perfil.js');

function admin(over: Partial<MeOnboarded['user']> = {}): MeOnboarded {
  return {
    needs_onboarding: false,
    user: {
      id: 'u',
      email: 'felipe@boosterchile.com',
      full_name: 'Felipe Vicencio',
      phone: '+56912345678',
      whatsapp_e164: '+56912345678',
      rut: '12.345.678-9',
      is_platform_admin: true,
      status: 'activo',
      ...over,
    },
    memberships: [],
    active_membership: null,
  } as MeOnboarded;
}

describe('PlatformAdminPerfilRoute (SC16)', () => {
  it('se monta dentro del marco del panel, sin exigir empresa, con regreso al panel', () => {
    meData = admin();
    search = {};
    render(<PlatformAdminPerfilRoute />);
    expect(screen.getByTestId('protected')).toHaveAttribute('data-me-requirement', 'skip');
    expect(screen.getByTestId('frame')).toHaveAttribute('data-volver', '/app/platform-admin');
  });

  it('muestra «Mi cuenta en Booster» con datos, formas de ingreso y verificación en dos pasos', () => {
    meData = admin();
    search = {};
    render(<PlatformAdminPerfilRoute />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Mi cuenta en Booster' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('profile-form')).toHaveAttribute('data-name', 'Felipe Vicencio');
    expect(screen.getByTestId('auth-providers')).toBeInTheDocument();
    expect(screen.getByTestId('two-factor')).toHaveAttribute('data-mfa-requerido', 'false');
  });

  it('?mfa=requerido → la verificación en dos pasos recibe el aviso', () => {
    meData = admin();
    search = { mfa: 'requerido' };
    render(<PlatformAdminPerfilRoute />);
    expect(screen.getByTestId('two-factor')).toHaveAttribute('data-mfa-requerido', 'true');
  });

  it('sin /me (falló) → avisa que no se pudo cargar, sin secciones', () => {
    meData = undefined;
    search = {};
    render(<PlatformAdminPerfilRoute />);
    expect(screen.getByText('No pudimos cargar tu perfil.')).toBeInTheDocument();
    expect(screen.queryByTestId('two-factor')).not.toBeInTheDocument();
  });

  it('sin registro en Booster (pre-onboarding) no monta las secciones', () => {
    meData = {
      needs_onboarding: true,
      firebase: { uid: 'fb', email: 'x@boosterchile.com' },
    } as unknown as MeResponse;
    search = {};
    render(<PlatformAdminPerfilRoute />);
    expect(screen.queryByTestId('two-factor')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-form')).not.toBeInTheDocument();
  });

  it('?mfa= con otro valor → sin aviso', () => {
    meData = admin();
    search = { mfa: 'otra-cosa' };
    render(<PlatformAdminPerfilRoute />);
    expect(screen.getByTestId('two-factor')).toHaveAttribute('data-mfa-requerido', 'false');
  });

  it('quien no es admin de Booster no ve las secciones (el marco ya le niega el panel)', () => {
    meData = admin({ is_platform_admin: false });
    search = {};
    render(<PlatformAdminPerfilRoute />);
    expect(screen.queryByTestId('two-factor')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-form')).not.toBeInTheDocument();
  });
});
