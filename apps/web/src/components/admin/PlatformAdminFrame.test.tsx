import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../../hooks/use-me.js';
import { vistaEmpresaElegida } from '../../lib/vista-admin.js';

/**
 * acceso-usuarios-empresa-panel SC9 — en el panel, la persona de Booster que
 * también es de una empresa ve «Ir a mi empresa» con el nombre de su empresa
 * activa. Sin membresía activa, el enlace no aparece.
 */

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    onClick,
    ...rest
  }: { children: ReactNode; to: string; onClick?: () => void }) => (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        onClick?.();
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));

vi.mock('../../hooks/use-auth.js', () => ({ signOutUser: vi.fn(async () => undefined) }));

let meData: MeResponse | undefined;
let meCargando = false;
let meError: Error | null = null;
vi.mock('../../hooks/use-me.js', () => ({
  useMe: () => ({ data: meData, isLoading: meCargando, error: meError }),
}));

const { PlatformAdminFrame } = await import('./PlatformAdminFrame.js');

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Membership = NonNullable<MeOnboarded['active_membership']>;

const MEMBRESIA: Membership = {
  id: 'm1',
  role: 'admin',
  status: 'activa',
  joined_at: null,
  empresa: {
    id: 'e1',
    legal_name: 'Retail Norte SpA',
    rut: '76274900-9',
    is_generador_carga: true,
    is_transportista: false,
    status: 'activa',
  },
};

function adminDeBooster(active: Membership | null): MeOnboarded {
  return {
    needs_onboarding: false,
    user: {
      id: 'u1',
      email: 'persona@boosterchile.com',
      full_name: 'Persona de Booster',
      phone: null,
      whatsapp_e164: null,
      rut: '11111111-1',
      is_platform_admin: true,
      status: 'activo',
    },
    memberships: active ? [active] : [],
    active_membership: active,
  };
}

function renderFrame() {
  return render(
    <PlatformAdminFrame volver={{ to: '/app/platform-admin', label: 'Volver' }}>
      <p>contenido</p>
    </PlatformAdminFrame>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  meData = undefined;
  meCargando = false;
  meError = null;
});

afterEach(() => {
  window.sessionStorage.clear();
});

describe('PlatformAdminFrame — Ir a mi empresa (SC9)', () => {
  it('con membresía activa muestra «Ir a mi empresa» con el nombre de la empresa', () => {
    meData = adminDeBooster(MEMBRESIA);
    renderFrame();

    const link = screen.getByTestId('platform-admin-ir-a-mi-empresa');
    expect(link).toHaveTextContent('Ir a mi empresa');
    expect(link).toHaveTextContent('Retail Norte SpA');
    expect(link).toHaveAttribute('href', '/app');
  });

  it('al usarlo deja elegida la web de la empresa en la pestaña', () => {
    meData = adminDeBooster(MEMBRESIA);
    renderFrame();

    expect(vistaEmpresaElegida()).toBe(false);
    fireEvent.click(screen.getByTestId('platform-admin-ir-a-mi-empresa'));
    expect(vistaEmpresaElegida()).toBe(true);
  });

  it('sin membresía activa no aparece', () => {
    meData = adminDeBooster(null);
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
  });

  it('con la membresía suspendida no aparece', () => {
    meData = adminDeBooster({ ...MEMBRESIA, status: 'suspendida' });
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
  });

  // La web del conductor no tiene el menú con «Panel de Booster»: desde ahí no
  // habría cómo volver al panel.
  it('con una membresía de conductor no aparece', () => {
    meData = adminDeBooster({ ...MEMBRESIA, role: 'conductor' });
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
  });

  it('con una membresía sin empresa (stakeholder) no aparece', () => {
    meData = adminDeBooster({ ...MEMBRESIA, role: 'stakeholder_sostenibilidad', empresa: null });
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
  });

  it('sin registro en Booster (pre-onboarding) no aparece', () => {
    meData = {
      needs_onboarding: true,
      firebase: {
        uid: 'fb',
        email: 'x@boosterchile.com',
        name: undefined,
        picture: undefined,
        email_verified: true,
      },
    };
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
  });

  it('mientras /me no responde no aparece y el panel se muestra igual', () => {
    renderFrame();
    expect(screen.queryByTestId('platform-admin-ir-a-mi-empresa')).not.toBeInTheDocument();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });
});

// .specs/mfa-admin-plataforma SC15: el admin llega a su perfil (verificación en
// dos pasos) desde la cabecera del panel, sin pasar por la web de una empresa.
describe('PlatformAdminFrame — Mi perfil (SC15)', () => {
  it('el admin de plataforma ve «Mi perfil» hacia /app/perfil, tenga o no empresa', () => {
    for (const membresia of [MEMBRESIA, null]) {
      meData = adminDeBooster(membresia);
      const { unmount } = renderFrame();
      const link = screen.getByTestId('platform-admin-mi-perfil');
      expect(link).toHaveTextContent('Mi perfil');
      expect(link).toHaveAttribute('href', '/app/perfil');
      unmount();
    }
  });

  it('sin registro en Booster (pre-onboarding) no aparece: el perfil lo mandaría al onboarding', () => {
    meData = {
      needs_onboarding: true,
      firebase: {
        uid: 'fb',
        email: 'x@boosterchile.com',
        name: undefined,
        picture: undefined,
        email_verified: true,
      },
    };
    renderFrame();
    expect(screen.queryByTestId('platform-admin-mi-perfil')).not.toBeInTheDocument();
  });

  // ProtectedRoute manda a /app/conductor a quien tiene contexto de conductor,
  // también con la membresía suspendida: el perfil no se alcanza desde ahí.
  it('con una membresía de conductor (activa o suspendida) no aparece', () => {
    for (const status of ['activa', 'suspendida'] as const) {
      meData = adminDeBooster({ ...MEMBRESIA, role: 'conductor', status });
      const { unmount } = renderFrame();
      expect(screen.queryByTestId('platform-admin-mi-perfil')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('quien no es de Booster no lo ve', () => {
    const me = adminDeBooster(MEMBRESIA);
    meData = { ...me, user: { ...me.user, is_platform_admin: false } };
    renderFrame();
    expect(screen.queryByTestId('platform-admin-mi-perfil')).not.toBeInTheDocument();
  });

  it('mientras /me no responde no aparece', () => {
    renderFrame();
    expect(screen.queryByTestId('platform-admin-mi-perfil')).not.toBeInTheDocument();
  });
});

// .specs/defectos-recorrido-2026-12-08 SC1
describe('PlatformAdminFrame — solo personal de Booster', () => {
  it('quien no es de Booster ve el aviso y no el contenido del panel', () => {
    const me = adminDeBooster(MEMBRESIA);
    meData = { ...me, user: { ...me.user, is_platform_admin: false } };
    renderFrame();
    expect(screen.getByTestId('panel-solo-booster')).toHaveTextContent(
      'Esta sección es del personal de Booster.',
    );
    expect(screen.getByRole('link', { name: 'Ir al Inicio' })).toHaveAttribute('href', '/app');
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
  });

  it('sin registro en Booster tampoco ve el contenido', () => {
    meData = {
      needs_onboarding: true,
      firebase: {
        uid: 'f1',
        email: 'x@y.cl',
        name: undefined,
        picture: undefined,
        email_verified: true,
      },
    };
    renderFrame();
    expect(screen.getByTestId('panel-solo-booster')).toBeInTheDocument();
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
  });

  it('mientras /me carga no monta el contenido', () => {
    meCargando = true;
    renderFrame();
    expect(screen.getByText('Cargando…')).toBeInTheDocument();
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
  });

  it('la persona de Booster ve el contenido', () => {
    meData = adminDeBooster(null);
    renderFrame();
    expect(screen.getByText('contenido')).toBeInTheDocument();
    expect(screen.queryByTestId('panel-solo-booster')).not.toBeInTheDocument();
  });

  it('si /me falla monta el contenido: el API es quien niega', () => {
    meError = new Error('red');
    renderFrame();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });
});
