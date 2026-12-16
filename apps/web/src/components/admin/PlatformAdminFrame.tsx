import { Button } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Building2, LogOut, ShieldCheck, User as UserIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { signOutUser } from '../../hooks/use-auth.js';
import { useMe } from '../../hooks/use-me.js';
import { elegirVistaEmpresa } from '../../lib/vista-admin.js';

/**
 * «Ir a mi empresa» para la persona de Booster que también es de una empresa
 * (acceso-usuarios-empresa-panel SC9). Solo con membresía activa a una
 * empresa; la elección queda en la pestaña y `/app` deja de redirigir al panel.
 * No se ofrece con una membresía de conductor: su web no tiene el menú con
 * «Panel de Booster» para volver.
 */
function IrAMiEmpresa() {
  const { data: me } = useMe({ enabled: true });
  if (!me || me.needs_onboarding) {
    return null;
  }
  const membresia = me.active_membership;
  if (
    !membresia ||
    membresia.status !== 'activa' ||
    !membresia.empresa ||
    membresia.role === 'conductor'
  ) {
    return null;
  }
  return (
    <Link
      to="/app"
      onClick={elegirVistaEmpresa}
      className="inline-flex min-w-0 items-center gap-1 rounded-md px-2 py-1 text-primary-700 text-sm transition hover:bg-primary-50"
      data-testid="platform-admin-ir-a-mi-empresa"
    >
      <Building2 className="h-4 w-4 shrink-0" aria-hidden />
      <span className="shrink-0">Ir a mi empresa</span>
      <span className="max-w-[10rem] truncate text-neutral-500">
        · {membresia.empresa.legal_name}
      </span>
    </Link>
  );
}

/**
 * «Mi perfil» en la cabecera del panel (`.specs/mfa-admin-plataforma` SC15):
 * ahí está la verificación en dos pasos del admin. Sin registro en Booster no
 * se ofrece, porque `/app/perfil` exige onboarding y lo mandaría a crearlo. Con
 * una membresía de conductor tampoco: `ProtectedRoute` lleva esa cuenta a la web
 * del conductor, que no tiene el perfil.
 */
function IrAMiPerfil() {
  const { data: me } = useMe({ enabled: true });
  if (!me || me.needs_onboarding || !me.user.is_platform_admin) {
    return null;
  }
  if (me.active_membership?.empresa && me.active_membership.role === 'conductor') {
    return null;
  }
  return (
    <Link
      to="/app/perfil"
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-neutral-700 text-sm transition hover:bg-neutral-100"
      data-testid="platform-admin-mi-perfil"
    >
      <UserIcon className="h-4 w-4 shrink-0" aria-hidden />
      Mi perfil
    </Link>
  );
}

/**
 * Marco del platform-admin. Cada pantalla, incluida la primera, ofrece un
 * regreso explícito: el índice vuelve al login y el resto vuelve al índice.
 */
export function PlatformAdminFrame({
  volver,
  children,
}: {
  volver: { to: '/login' | '/app/platform-admin'; label: string };
  children: ReactNode;
}) {
  const { data: me, isLoading: meCargando } = useMe({ enabled: true });
  async function handleSignOut() {
    await signOutUser();
  }
  // `/me` usa la misma regla que el API para el panel. A quien no es de
  // Booster no se le monta el contenido: antes veía el código de error del
  // API y todas las tarjetas (`.specs/defectos-recorrido-2026-12-08` SC1).
  // Si `/me` falla se monta como siempre: el API es quien niega.
  const sinAcceso = me != null && (me.needs_onboarding || !me.user.is_platform_admin);

  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="border-neutral-200 border-b bg-white pt-safe">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary-100 text-primary-700">
              <ShieldCheck className="h-5 w-5" aria-hidden />
            </div>
            <div>
              <div className="font-semibold text-neutral-900">Booster · Platform Admin</div>
              <div className="text-neutral-500 text-xs">Operaciones internas de plataforma</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <IrAMiEmpresa />
            <IrAMiPerfil />
            <Link
              to={volver.to}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-neutral-700 text-sm transition hover:bg-neutral-100"
              data-testid="platform-admin-volver"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              {volver.label}
            </Link>
            <Button variant="ghost" size="sm" type="button" onClick={() => void handleSignOut()}>
              <LogOut className="h-4 w-4" aria-hidden />
              Salir
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        {meCargando ? (
          <p className="text-neutral-600 text-sm">Cargando…</p>
        ) : sinAcceso ? (
          <div data-testid="panel-solo-booster">
            <h1 className="font-bold text-2xl text-neutral-900 tracking-tight">
              Esta sección es del personal de Booster.
            </h1>
            <p className="mt-2 text-neutral-600 text-sm">
              Tu cuenta no tiene acceso al panel de operaciones.
            </p>
            <Link
              to="/app"
              className="mt-4 inline-flex rounded-md bg-primary-600 px-4 py-2 font-medium text-sm text-white transition hover:bg-primary-700"
            >
              Ir al Inicio
            </Link>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
