import { Button } from '@booster-ai/ui-components';
import { zodResolver } from '@hookform/resolvers/zod';
import type { FirebaseError } from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  type MultiFactorResolver,
  type User,
} from 'firebase/auth';
import { Check, KeyRound, Mail, Plus, Shield, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  getLinkedProviders,
  linkGoogleProvider,
  linkPasswordProvider,
  reauthCurrent,
  resolverSegundoFactorDeIngreso,
  unlinkProvider,
  updatePasswordCurrent,
  useAuth,
} from '../../hooks/use-auth.js';
import { passwordPolicySchema } from '../../lib/password.js';
import { translateProviderAuthError } from '../../lib/translate-auth-error.js';
import { FormField, inputClass } from '../FormField.js';
import { CodigoSegundoFactor } from '../login/CodigoSegundoFactor.js';

/**
 * Sección "Acceso a tu cuenta" en /perfil. Lista los providers de auth
 * actuales del user y permite:
 *   - Agregar Google si no está linkeado.
 *   - Agregar email+password si no está linkeado (form embebido).
 *   - Quitar un provider (solo si quedaría al menos otro).
 *
 * Por qué esto importa: hoy si te registras con Google solo, no puedes
 * loguearte con email/password — Firebase considera providers separados
 * por el mismo email. Con este UI, el user puede vincular ambos a su
 * propia cuenta única (mismo firebase_uid, mismo row en `usuarios`).
 *
 * Firebase tiene reglas de seguridad: las operaciones sensibles
 * (linkWithCredential, unlink) requieren auth reciente. Si la sesión es
 * vieja, la API devuelve 'auth/requires-recent-login' y mostramos un
 * inline reauth flow.
 *
 * `.specs/mfa-admin-plataforma`: con app autenticadora, la re-autenticación
 * lanza `auth/multi-factor-auth-required`; pedimos el código y seguimos.
 */
export function AuthProvidersSection() {
  const { user } = useAuth();
  if (!user) {
    return null;
  }
  return <AuthProvidersBody user={user} />;
}

function AuthProvidersBody({ user }: { user: User }) {
  // Forzamos re-render manual al linkear/unlinkear porque user.providerData
  // muta in-place pero React no detecta el cambio sin un setState.
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  const providers = getLinkedProviders(user);
  // Comparamos contra los providerId canónicos del SDK de Firebase
  // (`GoogleAuthProvider.PROVIDER_ID` === 'google.com',
  // `EmailAuthProvider.PROVIDER_ID` === 'password'), NO contra substrings de
  // una URL. `Array.includes` hace igualdad exacta de elemento, así que no
  // hay riesgo de que un host arbitrario matchee (CodeQL
  // js/incomplete-url-substring-sanitization).
  const hasGoogle = providers.includes(GoogleAuthProvider.PROVIDER_ID);
  const hasPassword = providers.includes(EmailAuthProvider.PROVIDER_ID);

  return (
    <section className="mt-10">
      <h2 className="font-semibold text-neutral-900 text-xl">Acceso a tu cuenta</h2>
      <p className="mt-1 text-neutral-600 text-sm">
        Maneja cómo inicias sesión. Puedes tener Google y contraseña vinculados a la misma cuenta —
        el dato es el email.
      </p>

      <div className="mt-4 space-y-3" key={version}>
        <ProviderRow
          icon="google"
          title="Google"
          description={hasGoogle ? `Vinculada con ${user.email}` : 'No vinculada'}
          status={hasGoogle ? 'linked' : 'unlinked'}
          canRemove={hasGoogle && providers.length > 1}
          onAdd={async () => {
            await linkGoogleProvider(user);
            await user.reload();
            refresh();
          }}
          onRemove={async () => {
            await unlinkProvider(user, GoogleAuthProvider.PROVIDER_ID);
            await user.reload();
            refresh();
          }}
        />

        {hasPassword ? (
          <>
            <ProviderRow
              icon="password"
              title="Email + contraseña"
              description={`Vinculada con ${user.email}`}
              status="linked"
              canRemove={providers.length > 1}
              onRemove={async () => {
                await unlinkProvider(user, EmailAuthProvider.PROVIDER_ID);
                await user.reload();
                refresh();
              }}
            />
            <ChangePasswordForm user={user} />
          </>
        ) : (
          <PasswordLinkForm
            user={user}
            defaultEmail={user.email ?? ''}
            onLinked={() => {
              refresh();
            }}
          />
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Row genérico de provider
// ---------------------------------------------------------------------------

function ProviderRow({
  icon,
  title,
  description,
  status,
  canRemove,
  onAdd,
  onRemove,
}: {
  icon: 'google' | 'password';
  title: string;
  description: string;
  status: 'linked' | 'unlinked';
  canRemove: boolean;
  onAdd?: () => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function safeRun(fn: () => Promise<void>, label: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      const code = (err as FirebaseError).code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError(null);
      } else {
        setError(translateProviderAuthError(code) ?? `No pudimos ${label}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-neutral-600">
            {icon === 'google' ? (
              <Shield className="h-5 w-5" aria-hidden />
            ) : (
              <KeyRound className="h-5 w-5" aria-hidden />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2 font-medium text-neutral-900">
              {title}
              {status === 'linked' && (
                <span className="inline-flex items-center gap-1 rounded-md bg-success-50 px-2 py-0.5 font-medium text-success-700 text-xs">
                  <Check className="h-3 w-3" aria-hidden />
                  Vinculado
                </span>
              )}
            </div>
            <div className="mt-0.5 text-neutral-600 text-sm">{description}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {status === 'unlinked' && onAdd && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void safeRun(onAdd, 'vincular')}
              disabled={busy}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Vincular
            </Button>
          )}
          {status === 'linked' && canRemove && onRemove && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void safeRun(onRemove, 'quitar')}
              disabled={busy}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Quitar
            </Button>
          )}
        </div>
      </div>
      {error && (
        <div className="mt-3 rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm">
          {error}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form para linkear email+password (inline cuando no está linkeado)
// ---------------------------------------------------------------------------

const passwordLinkSchema = z.object({
  email: z.string().email('Email inválido.'),
  password: z.string().min(6, 'Mínimo 6 caracteres.'),
});

type PasswordLinkValues = z.infer<typeof passwordLinkSchema>;

function PasswordLinkForm({
  user,
  defaultEmail,
  onLinked,
}: {
  user: User;
  defaultEmail: string;
  onLinked: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [resolverMfa, setResolverMfa] = useState<MultiFactorResolver | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    setError,
    getValues,
    reset,
  } = useForm<PasswordLinkValues>({
    resolver: zodResolver(passwordLinkSchema),
    mode: 'onBlur',
    defaultValues: { email: defaultEmail, password: '' },
  });

  function closeAndReset() {
    setOpen(false);
    setNeedsReauth(false);
    reset({ email: defaultEmail, password: '' });
  }

  async function onSubmit(values: PasswordLinkValues) {
    try {
      await linkPasswordProvider(user, values.email, values.password);
      await user.reload();
      onLinked();
      closeAndReset();
    } catch (err) {
      const code = (err as FirebaseError).code;
      if (code === 'auth/requires-recent-login') {
        setNeedsReauth(true);
        setError('root', {
          message:
            'Por seguridad necesitamos confirmar tu identidad. Haz click en "Re-autenticar" para continuar.',
        });
      } else {
        setError('root', {
          message: translateProviderAuthError(code) ?? 'No pudimos vincular email + contraseña.',
        });
      }
    }
  }

  async function handleReauth() {
    try {
      await reauthCurrent(user, { type: 'google' });
    } catch (err) {
      const resolver = resolverSegundoFactorDeIngreso(err);
      if (resolver) {
        setResolverMfa(resolver);
        return;
      }
      const code = (err as FirebaseError).code;
      setError('root', {
        message: translateProviderAuthError(code) ?? 'No pudimos re-autenticar.',
      });
      return;
    }
    await vincularTrasReauth();
  }

  /** Reintenta el vínculo con los valores actuales del form. */
  async function vincularTrasReauth() {
    setNeedsReauth(false);
    setResolverMfa(null);
    try {
      const { email, password } = getValues();
      await linkPasswordProvider(user, email, password);
      await user.reload();
      onLinked();
      closeAndReset();
    } catch (err) {
      const code = (err as FirebaseError).code;
      setError('root', {
        message: translateProviderAuthError(code) ?? 'No pudimos vincular email + contraseña.',
      });
    }
  }

  if (resolverMfa) {
    return (
      <CodigoReauth
        resolver={resolverMfa}
        onExito={() => void vincularTrasReauth()}
        onCancelar={() => setResolverMfa(null)}
      />
    );
  }

  if (!open) {
    return (
      <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-neutral-600">
              <KeyRound className="h-5 w-5" aria-hidden />
            </div>
            <div>
              <div className="font-medium text-neutral-900">Email + contraseña</div>
              <div className="mt-0.5 text-neutral-600 text-sm">
                Agrega una contraseña para iniciar sesión sin Google.
              </div>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden />
            Agregar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-neutral-600">
          <Mail className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <div className="font-medium text-neutral-900">Vincular email + contraseña</div>
          <div className="mt-0.5 text-neutral-600 text-sm">
            Usa tu email actual o cualquier otro tuyo. Mínimo 6 caracteres en la contraseña.
          </div>
        </div>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
        <FormField
          label="Email"
          required
          error={errors.email?.message}
          render={({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="email"
              autoComplete="email"
              disabled={isSubmitting}
              {...register('email')}
              className={`${inputClass(!!errors.email)} disabled:bg-neutral-50`}
            />
          )}
        />
        <FormField
          label="Contraseña nueva"
          required
          hint="Mínimo 6 caracteres."
          error={errors.password?.message}
          render={({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="password"
              autoComplete="new-password"
              disabled={isSubmitting}
              {...register('password')}
              className={`${inputClass(!!errors.password)} disabled:bg-neutral-50`}
            />
          )}
        />
        {errors.root?.message && (
          <div className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm">
            {errors.root.message}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={closeAndReset} disabled={isSubmitting}>
            Cancelar
          </Button>
          {needsReauth ? (
            <Button variant="primary" onClick={() => void handleReauth()} disabled={isSubmitting}>
              Re-autenticar y vincular
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Vinculando…' : 'Vincular'}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form para cambiar la contraseña actual (solo si hasPassword=true)
// ---------------------------------------------------------------------------

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Ingresa tu contraseña actual.'),
    newPassword: passwordPolicySchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'No coincide con la nueva contraseña.',
  });

type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

function ChangePasswordForm({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [reauthMfa, setReauthMfa] = useState<{
    resolver: MultiFactorResolver;
    nueva: string;
  } | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    setError,
    reset,
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    mode: 'onBlur',
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  function closeAndReset() {
    setOpen(false);
    reset({ currentPassword: '', newPassword: '', confirmPassword: '' });
  }

  async function onSubmit(values: ChangePasswordValues) {
    setSavedAt(null);
    if (!user.email) {
      setError('root', { message: 'Tu cuenta no tiene un email asociado.' });
      return;
    }
    try {
      await reauthCurrent(user, {
        type: 'password',
        email: user.email,
        password: values.currentPassword,
      });
      await updatePasswordCurrent(user, values.newPassword);
      setSavedAt(new Date());
      closeAndReset();
    } catch (err) {
      const resolver = resolverSegundoFactorDeIngreso(err);
      if (resolver) {
        setReauthMfa({ resolver, nueva: values.newPassword });
        return;
      }
      mostrarFallaCambio(err);
    }
  }

  /** Re-autenticado con el código de la app: ahora sí cambia la contraseña. */
  async function cambiarTrasCodigo(nueva: string) {
    setReauthMfa(null);
    try {
      await updatePasswordCurrent(user, nueva);
      setSavedAt(new Date());
      closeAndReset();
    } catch (err) {
      mostrarFallaCambio(err);
    }
  }

  function mostrarFallaCambio(err: unknown) {
    const code = (err as FirebaseError).code;
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      setError('currentPassword', { message: 'Contraseña actual incorrecta.' });
    } else if (code === 'auth/weak-password') {
      // Defensivo: la política Booster ya cubre esto, pero por si Firebase
      // valida algo más estricto en el futuro.
      setError('newPassword', { message: 'Contraseña muy débil para Firebase.' });
    } else {
      setError('root', {
        message: translateProviderAuthError(code) ?? 'No pudimos cambiar la contraseña.',
      });
    }
  }

  if (reauthMfa) {
    const { resolver, nueva } = reauthMfa;
    return (
      <CodigoReauth
        resolver={resolver}
        onExito={() => void cambiarTrasCodigo(nueva)}
        onCancelar={() => setReauthMfa(null)}
      />
    );
  }

  if (!open) {
    return (
      <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-neutral-600">
              <KeyRound className="h-5 w-5" aria-hidden />
            </div>
            <div>
              <div className="font-medium text-neutral-900">Cambiar contraseña</div>
              <div className="mt-0.5 text-neutral-600 text-sm">
                Vas a necesitar tu contraseña actual para confirmar.
              </div>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Cambiar
          </Button>
        </div>
        {savedAt && (
          <div className="mt-3 rounded-md border border-success-200 bg-success-50 p-2 text-sm text-success-700">
            Contraseña actualizada.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-neutral-600">
          <KeyRound className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <div className="font-medium text-neutral-900">Cambiar contraseña</div>
          <div className="mt-0.5 text-neutral-600 text-sm">
            Confirma tu contraseña actual y elige una nueva.
          </div>
        </div>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
        <FormField
          label="Contraseña actual"
          required
          error={errors.currentPassword?.message}
          render={({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="password"
              autoComplete="current-password"
              disabled={isSubmitting}
              {...register('currentPassword')}
              className={`${inputClass(!!errors.currentPassword)} disabled:bg-neutral-50`}
            />
          )}
        />
        <FormField
          label="Nueva contraseña"
          required
          hint="Mínimo 8 caracteres, con mayúscula, minúscula y número."
          error={errors.newPassword?.message}
          render={({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="password"
              autoComplete="new-password"
              disabled={isSubmitting}
              {...register('newPassword')}
              className={`${inputClass(!!errors.newPassword)} disabled:bg-neutral-50`}
            />
          )}
        />
        <FormField
          label="Confirmar nueva contraseña"
          required
          error={errors.confirmPassword?.message}
          render={({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type="password"
              autoComplete="new-password"
              disabled={isSubmitting}
              {...register('confirmPassword')}
              className={`${inputClass(!!errors.confirmPassword)} disabled:bg-neutral-50`}
            />
          )}
        />
        {errors.root?.message && (
          <div className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm">
            {errors.root.message}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={closeAndReset} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Cambiando…' : 'Cambiar contraseña'}
          </Button>
        </div>
      </form>
    </div>
  );
}

// El mapeo de errores de provider-linking vive ahora en
// `../../lib/translate-auth-error.ts` (translateProviderAuthError) — colocado
// junto al de login pero como función separada (copy diferenciado por dominio).

/** Tarjeta con el código de la app autenticadora para confirmar la identidad. */
function CodigoReauth(props: {
  resolver: MultiFactorResolver;
  onExito: () => void;
  onCancelar: () => void;
}) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="font-medium text-neutral-900">Confirma tu identidad</div>
      <CodigoSegundoFactor
        {...props}
        instruccion="Ingresa el código de 6 dígitos de tu app autenticadora para continuar."
      />
    </div>
  );
}
