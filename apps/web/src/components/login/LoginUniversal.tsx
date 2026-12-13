import {
  USER_TYPE_HINT_LABEL,
  type UserTypeHint,
  ensureRutHasDash,
  loginRutSchema,
  rutSchema,
} from '@booster-ai/shared-schemas';
import { Button, PressableArea } from '@booster-ai/ui-components';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { MultiFactorResolver } from 'firebase/auth';
import {
  ArrowRight,
  Building2,
  KeyRound,
  Loader2,
  Package,
  ShieldCheck,
  Truck,
  Users,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { z } from 'zod';
import {
  resolverSegundoFactorDeIngreso,
  signInUniversalWithCustomToken,
  signInWithEmail,
} from '../../hooks/use-auth.js';
import { getApiUrl } from '../../lib/api-url.js';
import { logger } from '../../lib/logger.js';
import { CodigoSegundoFactor } from './CodigoSegundoFactor.js';

/**
 * Login universal (ADR-035 + ADR-093).
 *
 * Surface única para todos los roles. Dos pasos:
 *
 *   1. **Selector tipo usuario**: 5 botones. Hint de vista, no autorización.
 *
 *   2. **Credencial por tipo** (ADR-093):
 *      - Generador / Transporte / Conductor → RUT + clave numérica
 *      - Booster / Stakeholder → correo + clave Firebase
 *
 * NeedsRotation: 410 en login-rut guía a método anterior / activación.
 *
 * `.specs/mfa-admin-plataforma`: si la cuenta de correo tiene app autenticadora,
 * Firebase pide el código (`auth/multi-factor-auth-required`) y se muestra
 * `CodigoSegundoFactor`. Si un admin de plataforma intenta RUT + clave con el
 * MFA obligatorio encendido, el api responde 403 `admin_plataforma_usa_correo`
 * y lo mandamos al correo.
 */

function usaCorreoClave(tipo: UserTypeHint | null): boolean {
  return tipo === 'booster' || tipo === 'stakeholder';
}

type UniversalLoginSearch = {
  tipo?: UserTypeHint;
};

interface ActivateResponse {
  custom_token: string;
  synthetic_email: string;
  auth_method: 'rut_clave';
}

interface NeedsRotationResponse {
  error: 'needs_rotation' | 'needs_activation';
  code: 'needs_rotation' | 'needs_activation';
  message: string;
}

type Step = 'selector' | 'form' | 'needs-rotation' | 'needs-activation' | 'usa-correo';

/** Código estable del api para un admin de plataforma que intenta RUT + clave. */
const CODIGO_ADMIN_USA_CORREO = 'admin_plataforma_usa_correo';

interface UserTypeOption {
  value: UserTypeHint;
  label: string;
  description: string;
  Icon: typeof Truck;
}

const USER_TYPE_OPTIONS: UserTypeOption[] = [
  {
    value: 'carga',
    label: USER_TYPE_HINT_LABEL.carga,
    description: 'Genero cargas y necesito transportistas.',
    Icon: Package,
  },
  {
    value: 'transporte',
    label: USER_TYPE_HINT_LABEL.transporte,
    description: 'Tengo una empresa de transporte de carga.',
    Icon: Truck,
  },
  {
    value: 'conductor',
    label: USER_TYPE_HINT_LABEL.conductor,
    description: 'Soy conductor de un vehículo de carga.',
    Icon: Users,
  },
  {
    value: 'stakeholder',
    label: USER_TYPE_HINT_LABEL.stakeholder,
    description: 'Audito datos agregados (regulador, gremio, ONG).',
    Icon: Building2,
  },
  {
    value: 'booster',
    label: USER_TYPE_HINT_LABEL.booster,
    description: 'Soy parte del equipo Booster.',
    Icon: ShieldCheck,
  },
];

export function LoginUniversal() {
  const navigate = useNavigate();
  // Tanstack Router type-safe — esta route todavía no declara search params;
  // leemos lo que venga manualmente desde la URL como fallback compatible.
  const search = (useSearch({ strict: false }) ?? {}) as UniversalLoginSearch;
  const preselectedTipo = search.tipo;

  const [step, setStep] = useState<Step>(preselectedTipo ? 'form' : 'selector');
  const [tipo, setTipo] = useState<UserTypeHint | null>(preselectedTipo ?? null);
  const [rut, setRut] = useState('');
  const [clave, setClave] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rutError, setRutError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resolverMfa, setResolverMfa] = useState<MultiFactorResolver | null>(null);

  // Si el query param cambia (e.g. user navega entre subdominios), update tipo.
  useEffect(() => {
    if (preselectedTipo && preselectedTipo !== tipo) {
      setTipo(preselectedTipo);
      setStep('form');
    }
  }, [preselectedTipo, tipo]);

  function handleSelectTipo(t: UserTypeHint) {
    setTipo(t);
    setStep('form');
    setRut('');
    setClave('');
    setEmail('');
    setPassword('');
    setRutError(null);
    setSubmitError(null);
    setResolverMfa(null);
  }

  function handleBackToSelector() {
    setStep('selector');
    setTipo(null);
    setRut('');
    setClave('');
    setEmail('');
    setPassword('');
    setRutError(null);
    setSubmitError(null);
    setResolverMfa(null);
  }

  async function handleSubmitEmail(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const correo = email.trim().toLowerCase();
    if (!correo.includes('@')) {
      setSubmitError('Ingresa un correo válido.');
      return;
    }
    if (password.length < 6) {
      setSubmitError('Ingresa tu clave.');
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmail(correo, password);
      void navigate({ to: '/app' });
    } catch (err) {
      const resolver = resolverSegundoFactorDeIngreso(err);
      if (resolver) {
        setResolverMfa(resolver);
        return;
      }
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setSubmitError('Correo o clave incorrectos. Verifica e intenta de nuevo.');
      } else if (code === 'auth/user-disabled') {
        setSubmitError('Esta cuenta está desactivada. Contacta a soporte.');
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Error al conectar con el servidor.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setRutError(null);
    setSubmitError(null);

    // Pre-procesar: si el user tipeó solo dígitos (móvil bloquea el `-`
    // con inputMode numeric), insertar guión automáticamente antes del
    // dígito verificador. Idempotente — input con guión queda intacto.
    const rutWithDash = ensureRutHasDash(rut);
    const rutParsed = rutSchema.safeParse(rutWithDash);
    if (!rutParsed.success) {
      setRutError(rutParsed.error.issues[0]?.message ?? 'RUT inválido');
      return;
    }
    const cleanRut = rutParsed.data;

    if (!/^\d{6}$/.test(clave)) {
      setSubmitError('La clave debe ser exactamente 6 dígitos.');
      return;
    }

    const bodyParsed = loginRutSchema.safeParse({ rut: cleanRut, clave, tipo: tipo ?? undefined });
    if (!bodyParsed.success) {
      setSubmitError('Datos inválidos. Verifica RUT y clave.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${getApiUrl()}/auth/login-rut`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bodyParsed.data),
      });

      if (res.ok) {
        const body = (await res.json()) as ActivateResponse;
        await signInUniversalWithCustomToken(body.custom_token);
        void navigate({ to: '/app' });
        return;
      }

      if (res.status === 410) {
        const body = (await res.json()) as NeedsRotationResponse;
        setSubmitError(body.message);
        // Dos poblaciones distintas llegan acá con 410. Mandar a un conductor
        // sin activar a "usar tu método anterior" lo deja sin salida: nunca
        // tuvo Google ni contraseña, tiene un PIN. Pasó en producción.
        setStep(body.code === 'needs_activation' ? 'needs-activation' : 'needs-rotation');
        return;
      }

      if (res.status === 401) {
        setSubmitError('RUT o clave incorrectos. Verifica e intenta de nuevo.');
        return;
      }

      if (res.status === 403 && (await codigoDeError(res)) === CODIGO_ADMIN_USA_CORREO) {
        setStep('usa-correo');
        return;
      }

      if (res.status === 400) {
        setSubmitError('Datos inválidos. Verifica RUT y clave.');
        return;
      }

      setSubmitError(`Error inesperado (${res.status}). Intenta de nuevo.`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Error al conectar con el servidor.');
    } finally {
      setSubmitting(false);
    }
  }

  if (step === 'selector') {
    return <SelectorView onSelect={handleSelectTipo} />;
  }

  if (step === 'needs-activation') {
    return (
      <NeedsActivationView
        onBack={handleBackToSelector}
        message={submitError}
        rut={rut}
        tipo={tipo}
      />
    );
  }

  if (step === 'needs-rotation') {
    return <NeedsRotationView onBack={handleBackToSelector} message={submitError} />;
  }

  if (step === 'usa-correo') {
    return <UsaCorreoView onBack={handleBackToSelector} />;
  }

  if (usaCorreoClave(tipo) && resolverMfa) {
    return (
      <SegundoFactorView
        resolver={resolverMfa}
        onExito={() => {
          setResolverMfa(null);
          void navigate({ to: '/app' });
        }}
        onCancelar={() => {
          setResolverMfa(null);
          setPassword('');
        }}
      />
    );
  }

  if (usaCorreoClave(tipo)) {
    return (
      <EmailFormView
        tipo={tipo}
        email={email}
        password={password}
        submitError={submitError}
        submitting={submitting}
        onChangeEmail={setEmail}
        onChangePassword={setPassword}
        onSubmit={handleSubmitEmail}
        onBack={handleBackToSelector}
      />
    );
  }

  return (
    <FormView
      tipo={tipo}
      rut={rut}
      clave={clave}
      rutError={rutError}
      submitError={submitError}
      submitting={submitting}
      onChangeRut={setRut}
      onChangeClave={setClave}
      onSubmit={handleSubmit}
      onBack={handleBackToSelector}
    />
  );
}

// ---------------------------------------------------------------------------
// Selector — 5 botones de tipo de usuario
// ---------------------------------------------------------------------------

function SelectorView({ onSelect }: { onSelect: (t: UserTypeHint) => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div
        className="w-full max-w-2xl rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
        data-testid="login-universal-selector"
      >
        <div className="text-center">
          <h1 className="font-bold text-2xl text-neutral-900 tracking-tight">
            Bienvenido a Booster
          </h1>
          <p className="mt-2 text-neutral-600 text-sm">
            ¿Cómo te identificas en Booster? Elige una opción para continuar.
          </p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {USER_TYPE_OPTIONS.map((opt) => (
            <PressableArea
              key={opt.value}
              onClick={() => onSelect(opt.value)}
              className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-white p-4 text-left transition hover:border-primary-500 hover:bg-primary-50"
              data-testid={`login-tipo-${opt.value}`}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary-100 text-primary-700">
                <opt.Icon className="h-5 w-5" aria-hidden />
              </div>
              <div>
                <div className="font-semibold text-neutral-900">{opt.label}</div>
                <div className="mt-0.5 text-neutral-600 text-xs">{opt.description}</div>
              </div>
            </PressableArea>
          ))}
        </div>

        <p className="mt-6 text-center text-neutral-500 text-xs">
          Generador, transporte y conductor: RUT + clave numérica. Booster y stakeholder: correo +
          clave.
        </p>

        {/* Puerta discreta de contacto comercial (spec ws2-descubribilidad-login,
            decisión D6 del PO 2026-07-08): el alta es comercial
            (venta→credenciales), no self-service — copy aprobado, no reformular
            sin re-aprobación. El link legacy "método anterior" (→ /login?legacy=1)
            se retiró de ESTA pantalla por decisión D6: el flow legacy se retira
            antes de comercializar. El escape hatch en sí funciona (login.tsx
            `isLegacyForced` acepta 1/'1'/true) y lo sigue usando needs-rotation. */}
        <p className="mt-4 border-neutral-200 border-t pt-4 text-center text-neutral-500 text-xs">
          ¿Aún no trabajas con Booster?{' '}
          <a
            href="/solicitar-acceso"
            data-testid="login-link-solicitar-acceso"
            className="font-medium text-primary-600 hover:underline"
          >
            Conversemos
          </a>
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form — RUT + clave (paso 2)
// ---------------------------------------------------------------------------

interface FormViewProps {
  tipo: UserTypeHint | null;
  rut: string;
  clave: string;
  rutError: string | null;
  submitError: string | null;
  submitting: boolean;
  onChangeRut: (v: string) => void;
  onChangeClave: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onBack: () => void;
}

interface EmailFormViewProps {
  tipo: UserTypeHint | null;
  email: string;
  password: string;
  submitError: string | null;
  submitting: boolean;
  onChangeEmail: (v: string) => void;
  onChangePassword: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onBack: () => void;
}

/** ADR-093 — correo + clave Firebase para Booster y Stakeholder. */
function EmailFormView(props: EmailFormViewProps) {
  const label = props.tipo ? USER_TYPE_HINT_LABEL[props.tipo] : 'Ingresar';
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-50 text-primary-700">
            <KeyRound className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <div className="text-neutral-500 text-xs">Ingresar como</div>
            <h1 className="font-semibold text-neutral-900">{label}</h1>
          </div>
        </div>

        <form
          onSubmit={props.onSubmit}
          noValidate
          className="mt-6 space-y-4"
          data-testid="login-universal-email-form"
        >
          <label className="flex flex-col gap-1">
            <span className="font-medium text-neutral-700 text-sm">Correo</span>
            <input
              type="email"
              autoComplete="username"
              value={props.email}
              onChange={(e) => props.onChangeEmail(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
              placeholder="tu@correo.cl"
              data-testid="login-email-input"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-neutral-700 text-sm">Clave</span>
            <input
              type="password"
              autoComplete="current-password"
              value={props.password}
              onChange={(e) => props.onChangePassword(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
              data-testid="login-password-input"
            />
          </label>

          {props.submitError && (
            <div
              className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
              role="alert"
            >
              {props.submitError}
            </div>
          )}

          <Button
            variant="primary"
            type="submit"
            disabled={props.submitting}
            className="w-full"
            data-testid="login-submit"
          >
            {props.submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Entrando…
              </>
            ) : (
              <>
                Entrar
                <ArrowRight className="h-4 w-4" aria-hidden />
              </>
            )}
          </Button>

          <Button
            variant="ghost"
            onClick={props.onBack}
            className="w-full"
            data-testid="login-back-to-selector"
          >
            Cambiar tipo de usuario
          </Button>
        </form>
      </div>
    </div>
  );
}

function FormView(props: FormViewProps) {
  const label = props.tipo ? USER_TYPE_HINT_LABEL[props.tipo] : 'Ingresar';
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-50 text-primary-700">
            <KeyRound className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <div className="text-neutral-500 text-xs">Ingresar como</div>
            <h1 className="font-semibold text-neutral-900">{label}</h1>
          </div>
        </div>

        <form
          onSubmit={props.onSubmit}
          noValidate
          className="mt-6 space-y-4"
          data-testid="login-universal-form"
        >
          <label className="flex flex-col gap-1">
            <span className="font-medium text-neutral-700 text-sm">RUT</span>
            <input
              type="text"
              autoComplete="username"
              // inputMode="text" (no "numeric") — el RUT tiene guión y opcionalmente
              // "K" en el dígito verificador. El teclado numérico móvil bloquea
              // el guión y la letra. Si user tipea solo dígitos, ensureRutHasDash
              // lo formatea antes de validar.
              inputMode="text"
              value={props.rut}
              onChange={(e) => props.onChangeRut(e.target.value)}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
              placeholder="12.345.678-9 (también 123456789 funciona)"
              data-testid="login-rut-input"
            />
            {props.rutError && (
              <span className="text-danger-700 text-xs" role="alert">
                {props.rutError}
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-neutral-700 text-sm">Clave (6 dígitos)</span>
            <input
              type="password"
              autoComplete="current-password"
              inputMode="numeric"
              maxLength={6}
              value={props.clave}
              onChange={(e) => props.onChangeClave(e.target.value.replace(/\D/g, ''))}
              className="rounded-md border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
              placeholder="••••••"
              data-testid="login-clave-input"
            />
            <span className="text-neutral-500 text-xs">
              Si nunca configuraste tu clave, usa tu método anterior una vez para activarla.
            </span>
          </label>

          {/* `.specs/restablecer-clave-panel`: quien olvidó su clave la cambia
              con un código que le llega al correo (ADR-097). Lleva el RUT ya tecleado. */}
          <p className="text-neutral-600 text-sm">
            ¿Olvidaste tu clave?{' '}
            <a
              href={hrefRestablecerClave(props.rut)}
              className="font-medium text-primary-700 underline"
              data-testid="login-link-restablecer-clave"
            >
              Recupérala con un código en tu correo
            </a>
            .
          </p>

          {/* La activación tiene que ser ENCONTRABLE desde el flujo principal.
              `/login/conductor` existía en producción pero solo se alcanzaba
              sabiendo la URL, desde la pantalla legacy, o fallando un login
              primero — que es lo que le pasó al conductor 5864136-7. */}
          {props.tipo === 'conductor' && (
            <p className="rounded-md border border-primary-200 bg-primary-50 p-3 text-primary-800 text-sm">
              ¿Es tu primera vez? Tu empresa te dio un <strong>PIN de 6 dígitos</strong>.{' '}
              <a
                href="/login/conductor"
                className="font-medium text-primary-700 underline"
                data-testid="login-link-activar-conductor"
              >
                Activa tu cuenta aquí
              </a>{' '}
              y crea tu clave.
            </p>
          )}
          {/* Quien no es conductor llega con un código de activación que le
              entregó Booster o su empresa; su camino es `/activar`. */}
          {props.tipo !== 'conductor' && (
            <p className="rounded-md border border-primary-200 bg-primary-50 p-3 text-primary-800 text-sm">
              ¿Te dieron un código de activación?{' '}
              <a
                href="/activar"
                className="font-medium text-primary-700 underline"
                data-testid="login-link-activar-codigo"
              >
                Activa tu cuenta
              </a>{' '}
              y crea tu clave.
            </p>
          )}

          {props.submitError && (
            <div
              className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
              role="alert"
            >
              {props.submitError}
            </div>
          )}

          <Button
            variant="primary"
            type="submit"
            disabled={props.submitting}
            className="w-full"
            data-testid="login-submit"
          >
            {props.submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Ingresando…
              </>
            ) : (
              <>
                Ingresar
                <ArrowRight className="h-4 w-4" aria-hidden />
              </>
            )}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={props.onBack}
            className="w-full"
            data-testid="login-back-to-selector"
          >
            Cambiar tipo de usuario
          </Button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeedsActivation — la cuenta provisoria que todavía no se activó.
//
// Existe por un incidente de producción (2026-08-03): un conductor recién dado
// de alta entró por acá y le ofrecimos "Usar método anterior (Google o email +
// contraseña)". Nunca tuvo método anterior. Quedó sin poder entrar.
//
// El 410 no dice si la cuenta es de conductor (PIN, `/login/conductor`) o de
// alguien que Booster o su empresa dio de alta con un código (`/activar`). Se
// decide con el tipo que eligió la persona y siempre se ofrece el otro camino.
// ---------------------------------------------------------------------------

/** `/restablecer-clave` con el RUT ya tecleado, solo si es un RUT válido. */
function hrefRestablecerClave(rut: string): string {
  const parsed = rutSchema.safeParse(ensureRutHasDash(rut.replace(/\./g, '').trim()));
  return parsed.success
    ? `/restablecer-clave?rut=${encodeURIComponent(parsed.data)}`
    : '/restablecer-clave';
}

function conRut(path: '/login/conductor' | '/activar', rut: string): string {
  return rut ? `${path}?rut=${encodeURIComponent(rut)}` : path;
}

function NeedsActivationView({
  onBack,
  message,
  rut,
  tipo,
}: { onBack: () => void; message: string | null; rut: string; tipo: UserTypeHint | null }) {
  // Arrastramos el RUT ya tecleado: el conductor está en su celular, muchas
  // veces en la cabina, y no tiene por qué escribirlo dos veces.
  const rutLimpio = ensureRutHasDash(rut.replace(/\./g, '').trim());
  const esConductor = tipo === 'conductor';
  const hrefConductor = conRut('/login/conductor', rutLimpio);
  const hrefCodigo = conRut('/activar', rutLimpio);

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-primary-200 bg-primary-50 p-6 shadow-sm">
        <h1 className="font-semibold text-lg text-primary-900">Activa tu cuenta primero</h1>
        {esConductor ? (
          <>
            <p className="mt-2 text-primary-800 text-sm">
              {message ??
                'Tu cuenta todavía no está activada. Usa el PIN de 6 dígitos que te dio tu empresa.'}
            </p>
            <p className="mt-3 text-primary-700 text-sm">
              Con ese PIN vas a crear tu propia clave de 6 dígitos. Después entras siempre con tu
              RUT y esa clave.
            </p>
          </>
        ) : (
          <>
            <p className="mt-2 text-primary-800 text-sm">
              Tu cuenta todavía no está activada. Usa el código de activación que te entregó Booster
              o tu empresa.
            </p>
            <p className="mt-3 text-primary-700 text-sm">
              Con ese código vas a crear tu propia clave de 6 dígitos. Después entras siempre con tu
              RUT y esa clave.
            </p>
          </>
        )}
        <div className="mt-4 flex flex-col gap-2">
          <a
            href={esConductor ? hrefConductor : hrefCodigo}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-3 font-medium text-base text-white hover:bg-primary-700"
            data-testid="needs-activation-go-activar"
          >
            Activar mi cuenta
          </a>
          <a
            href={esConductor ? hrefCodigo : hrefConductor}
            className="text-center font-medium text-primary-700 text-sm underline"
            data-testid="needs-activation-alternativa"
          >
            {esConductor ? '¿Te dio de alta Booster o tu empresa?' : '¿Eres conductor?'}
          </a>
          <Button variant="ghost" onClick={onBack}>
            Cambiar tipo de usuario
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Verificación en dos pasos (`.specs/mfa-admin-plataforma`)
// ---------------------------------------------------------------------------

const errorApiSchema = z.object({ code: z.string() });

/** Lee `code` del cuerpo JSON de un error del api; `null` si no viene. */
async function codigoDeError(res: Response): Promise<string | null> {
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    logger.warn({ err, status: res.status }, 'login-rut: respuesta de error sin JSON');
    return null;
  }
  const parsed = errorApiSchema.safeParse(body);
  return parsed.success ? parsed.data.code : null;
}

function SegundoFactorView(props: {
  resolver: MultiFactorResolver;
  onExito: () => void;
  onCancelar: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
        <h1 className="font-semibold text-neutral-900">Verificación en dos pasos</h1>
        <CodigoSegundoFactor {...props} />
      </div>
    </div>
  );
}

/**
 * El personal Booster entra con correo, clave y código de su app (ADR-093).
 * Enlace y no cambio de estado: el `useEffect` de `?tipo=` revertiría el tipo.
 */
function UsaCorreoView({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-primary-200 bg-primary-50 p-6 shadow-sm">
        <h1 className="font-semibold text-lg text-primary-900">Entra con tu correo</h1>
        <p className="mt-2 text-primary-800 text-sm">
          Tu cuenta es del personal Booster: entra con tu correo y tu clave.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <a
            href="/login?tipo=booster"
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-3 font-medium text-base text-white hover:bg-primary-700"
            data-testid="usa-correo-ir"
          >
            Entrar con mi correo
          </a>
          <Button variant="ghost" onClick={onBack}>
            Cambiar tipo de usuario
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// NeedsRotation — guía al usuario a setear su primera clave (PR 3 wire UI)
// ---------------------------------------------------------------------------

function NeedsRotationView({ onBack, message }: { onBack: () => void; message: string | null }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <div className="w-full max-w-md rounded-lg border border-amber-200 bg-amber-50 p-6 shadow-sm">
        <h1 className="font-semibold text-amber-900 text-lg">Configura tu clave numérica</h1>
        <p className="mt-2 text-amber-800 text-sm">
          {message ??
            'Tu cuenta todavía no tiene una clave numérica. Necesitamos que la actives una sola vez.'}
        </p>
        <p className="mt-3 text-amber-700 text-sm">
          Inicia sesión con tu método anterior (Google o email + contraseña) y te guiaremos para
          crear tu nueva clave de 6 dígitos. Después podrás usarla siempre.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <a
            href="/login?legacy=1"
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 font-medium text-sm text-white hover:bg-primary-700"
            data-testid="needs-rotation-go-legacy"
          >
            Usar método anterior
          </a>
          <Button variant="ghost" onClick={onBack}>
            Cambiar tipo de usuario
          </Button>
        </div>
      </div>
    </div>
  );
}
