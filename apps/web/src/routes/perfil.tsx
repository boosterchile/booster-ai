import { Link, useSearch } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { z } from 'zod';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { AuthProvidersSection } from '../components/profile/AuthProvidersSection.js';
import { ProfileForm } from '../components/profile/ProfileForm.js';
import { TwoFactorSection } from '../components/profile/TwoFactorSection.js';
import type { MeResponse } from '../hooks/use-me.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

/**
 * /app/perfil — edición del perfil del usuario logueado.
 *
 * Permite cambiar full_name, phone, whatsapp_e164 y (si está null) rut.
 * El email y la empresa activa se gestionan por separado.
 *
 * `?mfa=requerido`: la web llega acá cuando el api respondió 403
 * `mfa_requerido` (`.specs/mfa-admin-plataforma`); la sección de verificación
 * en dos pasos explica qué hacer. Esa sección es solo para admins de
 * plataforma: quien entra con RUT + clave no puede enrolar un segundo factor.
 */

const perfilSearchSchema = z.object({ mfa: z.literal('requerido').optional() }).catch({});
export function PerfilRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        return <PerfilPage me={ctx.me} />;
      }}
    </ProtectedRoute>
  );
}

function PerfilPage({ me }: { me: MeOnboarded }) {
  // La ruta no declara validateSearch: se valida acá con Zod.
  const mfaRequerido =
    perfilSearchSchema.parse(useSearch({ strict: false }) ?? {}).mfa === 'requerido';
  return (
    <Layout me={me} title="Mi cuenta">
      <div className="mx-auto max-w-3xl">
        <Link
          to="/app"
          className="mb-4 inline-flex items-center gap-1 text-neutral-600 text-sm transition hover:text-neutral-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Volver al inicio
        </Link>
        <h1 className="font-bold text-3xl text-neutral-900 tracking-tight">Mi cuenta</h1>
        <p className="mt-1 text-neutral-600 text-sm">
          Mantén tus datos al día para recibir notificaciones y cumplir requisitos administrativos.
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

        {me.user.is_platform_admin && <TwoFactorSection mfaRequerido={mfaRequerido} />}
      </div>
    </Layout>
  );
}
