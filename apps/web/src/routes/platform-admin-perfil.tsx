import { useSearch } from '@tanstack/react-router';
import { z } from 'zod';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { PlatformAdminFrame } from '../components/admin/PlatformAdminFrame.js';
import { AuthProvidersSection } from '../components/profile/AuthProvidersSection.js';
import { ProfileForm } from '../components/profile/ProfileForm.js';
import { TwoFactorSection } from '../components/profile/TwoFactorSection.js';
import { useMe } from '../hooks/use-me.js';

/**
 * `/app/platform-admin/perfil` — «Mi perfil» del admin de Booster dentro del
 * panel (`.specs/mfa-admin-plataforma` SC16): sus datos, sus formas de ingreso
 * y la verificación en dos pasos, que es opcional. No exige empresa ni pasa
 * por la web de una empresa.
 *
 * `?mfa=requerido`: la web llega acá cuando el api respondió 403
 * `mfa_requerido` (solo con el flag encendido).
 */

const perfilSearchSchema = z.object({ mfa: z.literal('requerido').optional() }).catch({});

export function PlatformAdminPerfilRoute() {
  return (
    <ProtectedRoute meRequirement="skip">
      {() => (
        <PlatformAdminFrame volver={{ to: '/app/platform-admin', label: 'Volver' }}>
          <PerfilDelPanel />
        </PlatformAdminFrame>
      )}
    </ProtectedRoute>
  );
}

function PerfilDelPanel() {
  const { data: me } = useMe({ enabled: true });
  // La ruta no declara validateSearch: se valida acá con Zod.
  const mfaRequerido =
    perfilSearchSchema.parse(useSearch({ strict: false }) ?? {}).mfa === 'requerido';

  if (!me) {
    return <p className="text-neutral-600 text-sm">No pudimos cargar tu perfil.</p>;
  }
  // El marco ya le muestra «Esta sección es del personal de Booster» a quien
  // no lo es; aquí solo se evita montar las secciones.
  if (me.needs_onboarding || !me.user.is_platform_admin) {
    return null;
  }
  return (
    <div className="max-w-3xl">
      <h1 className="font-bold text-3xl text-neutral-900 tracking-tight">Mi cuenta en Booster</h1>
      <p className="mt-1 text-neutral-600 text-sm">
        Tus datos, tus formas de ingreso y la verificación en dos pasos, que es opcional.
      </p>
      <div className="mt-8">
        <ProfileForm
          initial={{
            full_name: me.user.full_name,
            phone: me.user.phone,
            whatsapp_e164: me.user.whatsapp_e164,
            rut: me.user.rut,
          }}
        />
      </div>
      <AuthProvidersSection />
      <TwoFactorSection mfaRequerido={mfaRequerido} />
    </div>
  );
}
