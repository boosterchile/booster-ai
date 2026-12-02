import { Button } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCircle2, Copy, RotateCcwIcon, UserPlusIcon, XCircle } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { ApiError, api } from '../lib/api-client.js';

/**
 * T10 SEC-001 Sprint 2b — `/app/platform-admin/signup-requests`
 * (sec-001-cierre §3 H1.2 SC-1.2.1 completion; ADR-052).
 *
 * Dashboard admin para procesar signup-requests en estado
 * `pendiente_aprobacion`. Approve crea el Firebase User vía backend Admin
 * SDK + INSERT users + notify user; Reject solo marca rechazado.
 *
 * Auth: BOOSTER_PLATFORM_ADMIN_EMAILS allowlist (403 si no en la lista).
 * Server-side enforcement; UI muestra error genérico si 403.
 *
 * Feature flag: si `SIGNUP_REQUEST_FLOW_ACTIVATED=false`, el backend
 * retorna 503 + `code: signup_flow_disabled` → UI muestra "Coming soon".
 *
 * Single-file pattern paridad `platform-admin-observability.tsx`.
 *
 * **W1.4 (hito-2-corfo-mes-8, desviación 8)**: mientras el notifier de email
 * real (`EmailSignupRequestNotifier`) no exista (Fase 2, mes 9), el admin
 * autenticado es el ÚNICO canal de entrega del link de onboarding. Cuando el
 * approve responde con `onboarding_link` (flag `ADMIN_PROVISIONED_ONBOARDING_ENABLED`
 * ON + secret configurado), esta página lo guarda en un estado separado
 * (`onboardingLinks`, keyed por request id) — separado de `state.requests`
 * porque GET solo devuelve pendientes y el refetch post-approve ya no incluye
 * la solicitud recién aprobada.
 */

interface SignupRequest {
  id: string;
  email: string;
  nombre_completo: string;
  /** Frente 4 §1: nulos en las solicitudes anteriores. */
  tipo_solicitante?: 'envia_carga' | 'transporta_carga' | null;
  empresa?: string | null;
  telefono?: string | null;
  estado: 'pendiente_aprobacion' | 'aprobado' | 'rechazado';
  solicitado_en: string;
}

const TIPO_SOLICITANTE: Record<'envia_carga' | 'transporta_carga', string> = {
  envia_carga: 'Envía carga',
  transporta_carga: 'Transporta carga',
};

interface ListResponse {
  signup_requests: SignupRequest[];
}

interface ApproveResponse {
  ok: boolean;
  outcome: string;
  firebase_uid: string;
  user_id: string | null;
  onboarding_link?: string;
  onboarding_link_expires_at?: string;
  /** T2.0 — password reset de Firebase: la vía de acceso del aprobado. */
  access_link?: string;
  /** El enlace salió por correo a la persona (`.specs/frente4-alta-primer-viaje` §3). */
  enlace_enviado?: boolean;
}

interface OnboardingLinkInfo {
  email: string;
  nombreCompleto: string;
  link: string;
  /** El enlace ya le llegó por correo; el panel lo muestra como respaldo. */
  enviado?: boolean;
  expiresAt: string;
  /**
   * T2.0 — link de acceso. La cuenta que crea el approve no tiene contraseña y
   * su email está sin verificar; completar este reset resuelve ambas cosas
   * (Firebase verifica el email al consumirlo), que es lo que el gate de
   * `/empresas/onboarding-admin` exige. `undefined` si Firebase falló al
   * generarlo — el alta se entrega igual.
   */
  accessLink?: string;
}

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; requests: SignupRequest[] }
  | { kind: 'coming_soon' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string };

export function PlatformAdminSignupRequestsRoute() {
  return (
    <ProtectedRoute meRequirement="skip">
      {() => <PlatformAdminSignupRequestsPage />}
    </ProtectedRoute>
  );
}

function PlatformAdminSignupRequestsPage() {
  const [state, setState] = useState<LoadState>({ kind: 'idle' });
  const [actionInFlight, setActionInFlight] = useState<string | null>(null);
  // W1.4 — separado de `state.requests`: sobrevive el refetch que ya no
  // incluye la solicitud recién aprobada (GET solo devuelve pendientes).
  const [onboardingLinks, setOnboardingLinks] = useState<Record<string, OnboardingLinkInfo>>({});

  const fetchList = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const res = await api.get<ListResponse>('/admin/signup-requests');
      setState({ kind: 'loaded', requests: res.signup_requests });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 503 && err.code === 'signup_flow_disabled') {
          setState({ kind: 'coming_soon' });
          return;
        }
        if (err.status === 403) {
          setState({ kind: 'forbidden' });
          return;
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      setState({ kind: 'error', message: msg });
    }
  }, []);

  useEffect(() => {
    void fetchList();
  }, [fetchList]);

  const handleApprove = useCallback(
    async (req: SignupRequest) => {
      if (!confirm(`Aprobar a ${req.email} (${req.nombre_completo})?`)) {
        return;
      }
      setActionInFlight(req.id);
      try {
        const res = await api.post<ApproveResponse>(`/admin/signup-requests/${req.id}/approve`, {});
        if (res.onboarding_link && res.onboarding_link_expires_at) {
          const link = res.onboarding_link;
          const expiresAt = res.onboarding_link_expires_at;
          const accessLink = res.access_link;
          setOnboardingLinks((prev) => ({
            ...prev,
            [req.id]: {
              email: req.email,
              nombreCompleto: req.nombre_completo,
              link,
              expiresAt,
              enviado: res.enlace_enviado === true,
              ...(accessLink ? { accessLink } : {}),
            },
          }));
        }
        await fetchList();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        alert(`Error al aprobar: ${msg}`);
      } finally {
        setActionInFlight(null);
      }
    },
    [fetchList],
  );

  const dismissOnboardingLink = useCallback((id: string) => {
    setOnboardingLinks((prev) => {
      if (!(id in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const handleReject = useCallback(
    async (req: SignupRequest) => {
      const reason = prompt(`Motivo del rechazo para ${req.email} (opcional):`);
      if (reason === null) {
        // User canceled.
        return;
      }
      setActionInFlight(req.id);
      try {
        await api.post(`/admin/signup-requests/${req.id}/reject`, {
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        });
        await fetchList();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        alert(`Error al rechazar: ${msg}`);
      } finally {
        setActionInFlight(null);
      }
    },
    [fetchList],
  );

  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="border-neutral-200 border-b bg-white pt-safe">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <UserPlusIcon className="h-6 w-6 text-primary-600" aria-hidden />
            <div>
              <div className="font-semibold text-neutral-900">Solicitudes de registro</div>
              <div className="text-neutral-500 text-xs">
                Aprobar o rechazar nuevas cuentas (admin-approval gate · ADR-052)
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void fetchList()}
              disabled={state.kind === 'loading'}
            >
              <RotateCcwIcon className="h-4 w-4" aria-hidden />
              Refrescar
            </Button>
            <Link
              to="/app/platform-admin"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-neutral-700 text-sm transition hover:bg-neutral-100"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Volver
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-6">
        {state.kind === 'loaded' ? (
          <AltaExencionForm
            onIssued={(solicitudId, info) => {
              setOnboardingLinks((prev) => ({ ...prev, [solicitudId]: info }));
            }}
          />
        ) : null}

        {Object.entries(onboardingLinks).map(([id, info]) => (
          <OnboardingLinkPanel key={id} info={info} onDismiss={() => dismissOnboardingLink(id)} />
        ))}

        {state.kind === 'idle' || state.kind === 'loading' ? (
          <div className="rounded border border-neutral-200 bg-white p-8 text-center text-neutral-500">
            Cargando…
          </div>
        ) : state.kind === 'coming_soon' ? (
          <div className="rounded border border-amber-200 bg-amber-50 p-8 text-center">
            <div className="font-semibold text-amber-900">Próximamente</div>
            <p className="mt-2 text-amber-800 text-sm">
              El flow de aprobación de signup-requests está deshabilitado (
              <code className="rounded bg-amber-100 px-1">SIGNUP_REQUEST_FLOW_ACTIVATED=false</code>
              ). Flipear la flag en config para activar.
            </p>
          </div>
        ) : state.kind === 'forbidden' ? (
          <div className="rounded border border-red-200 bg-red-50 p-8 text-center">
            <div className="font-semibold text-red-900">Acceso restringido</div>
            <p className="mt-2 text-red-800 text-sm">
              Solo platform-admins (BOOSTER_PLATFORM_ADMIN_EMAILS) pueden acceder.
            </p>
          </div>
        ) : state.kind === 'error' ? (
          <div className="rounded border border-red-200 bg-red-50 p-8 text-center">
            <div className="font-semibold text-red-900">Error al cargar</div>
            <p className="mt-2 text-red-800 text-sm">{state.message}</p>
          </div>
        ) : state.requests.length === 0 ? (
          <div className="rounded border border-neutral-200 bg-white p-8 text-center text-neutral-500">
            Sin solicitudes pendientes.
          </div>
        ) : (
          <div className="overflow-hidden rounded border border-neutral-200 bg-white">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-neutral-700">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Email</th>
                  <th className="px-4 py-2 text-left font-medium">Nombre</th>
                  <th className="px-4 py-2 text-left font-medium">Empresa</th>
                  <th className="px-4 py-2 text-left font-medium">Qué hace</th>
                  <th className="px-4 py-2 text-left font-medium">Teléfono</th>
                  <th className="px-4 py-2 text-left font-medium">Solicitado</th>
                  <th className="px-4 py-2 text-right font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {state.requests.map((req) => {
                  const busy = actionInFlight === req.id;
                  return (
                    <tr key={req.id} className={busy ? 'opacity-50' : undefined}>
                      <td className="px-4 py-2 font-mono text-neutral-900 text-xs">{req.email}</td>
                      <td className="px-4 py-2 text-neutral-900">{req.nombre_completo}</td>
                      <td className="px-4 py-2 text-neutral-900">{req.empresa ?? '—'}</td>
                      <td className="px-4 py-2 text-neutral-700">
                        {req.tipo_solicitante ? TIPO_SOLICITANTE[req.tipo_solicitante] : '—'}
                      </td>
                      <td className="px-4 py-2 text-neutral-700">{req.telefono ?? '—'}</td>
                      <td className="px-4 py-2 text-neutral-600">
                        {new Date(req.solicitado_en).toLocaleString('es-CL')}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void handleApprove(req)}
                          disabled={busy}
                          className="mr-2"
                        >
                          <CheckCircle2 className="h-3 w-3" aria-hidden />
                          Aprobar
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void handleReject(req)}
                          disabled={busy}
                        >
                          <XCircle className="h-3 w-3" aria-hidden />
                          Rechazar
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

/**
 * W1.4 — panel copiable con el link de onboarding one-shot. Vive por fuera de
 * la tabla (la solicitud ya no aparece en `pendientes` tras el approve) y NO
 * se vuelve a mostrar tras dismiss/reload — el token es one-shot, así que
 * perder este panel sin copiarlo obliga al admin a re-emitir (no hay replay
 * server-side posible ni deseable).
 */
function mensajeExencion(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'email_already_registered') {
      return 'Ese correo ya tiene una cuenta en Booster.';
    }
    if (err.code === 'alta_ya_emitida') {
      return 'Ya se emitió un alta para ese correo. Si el enlace venció, hay que revisarlo a mano.';
    }
    if (err.code === 'solicitud_pendiente') {
      return 'Ese correo ya tiene una solicitud pendiente. Apruébala en la lista.';
    }
    if (err.code === 'firebase_user_already_exists') {
      return 'Ese correo ya existe en el acceso. Hay que revisarlo a mano.';
    }
    if (err.status === 503) {
      return 'El alta por enlace no está activada en este entorno.';
    }
    if (err.status === 400) {
      return 'Revisa el nombre y el correo.';
    }
  }
  return 'No se pudo emitir el enlace.';
}

interface ExencionResponse {
  ok: boolean;
  outcome: string;
  firebase_uid: string;
  solicitud_id: string;
  onboarding_link: string;
  onboarding_link_expires_at: string;
  enlace_enviado?: boolean;
}

/**
 * Alta por exención (`.specs/alta-membresia` fase 1). El admin emite el mismo
 * enlace de un solo uso sin que la persona haya pasado por `/solicitar-acceso`.
 * La persona elige su RUT y su clave en `/onboarding-admin`. El cobro de la
 * membresía no entra por este formulario.
 */
function AltaExencionForm({
  onIssued,
}: {
  onIssued: (solicitudId: string, info: OnboardingLinkInfo) => void;
}) {
  const [nombreCompleto, setNombreCompleto] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.post<ExencionResponse>('/admin/signup-requests/exencion', {
        email: email.trim(),
        nombreCompleto: nombreCompleto.trim(),
        admision: 'exencion_admin',
      });
      onIssued(res.solicitud_id, {
        email: email.trim(),
        nombreCompleto: nombreCompleto.trim(),
        link: res.onboarding_link,
        expiresAt: res.onboarding_link_expires_at,
        enviado: res.enlace_enviado === true,
      });
      setNombreCompleto('');
      setEmail('');
    } catch (err) {
      setError(mensajeExencion(err));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = nombreCompleto.trim().length > 0 && email.trim().length > 0 && !submitting;

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="mb-4 rounded-lg border border-primary-200 bg-white p-4"
    >
      <h2 className="font-semibold text-neutral-900">Alta sin cobro de membresía</h2>
      <p className="mt-1 max-w-3xl text-neutral-600 text-sm">
        Emite el enlace para un cliente que no pasa por caja: piloto, camión exento o factura por
        transferencia. La persona completa su empresa, su RUT y elige su clave de 6 dígitos. La
        empresa queda pendiente de verificación hasta que la actives.
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-1 flex-col gap-1 text-neutral-700 text-sm">
          Nombre
          <input
            value={nombreCompleto}
            onChange={(event) => setNombreCompleto(event.target.value)}
            autoComplete="name"
            className="rounded-md border border-neutral-300 px-3 py-2 text-neutral-900"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-neutral-700 text-sm">
          Correo
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            className="rounded-md border border-neutral-300 px-3 py-2 text-neutral-900"
          />
        </label>
        <Button variant="primary" type="submit" disabled={!canSubmit}>
          {submitting ? 'Emitiendo…' : 'Emitir enlace de alta'}
        </Button>
      </div>
      {error ? <p className="mt-2 text-red-700 text-sm">{error}</p> : null}
    </form>
  );
}

function OnboardingLinkPanel({
  info,
  onDismiss,
}: {
  info: OnboardingLinkInfo;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [clipboardFailed, setClipboardFailed] = useState(false);
  const [accessCopied, setAccessCopied] = useState(false);
  const [accessClipboardFailed, setAccessClipboardFailed] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accessTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) {
        clearTimeout(copyTimer.current);
      }
      if (accessTimer.current !== null) {
        clearTimeout(accessTimer.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(info.link);
      setClipboardFailed(false);
      setCopied(true);
      if (copyTimer.current !== null) {
        clearTimeout(copyTimer.current);
      }
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      // Sin clipboard API (http local, permiso denegado, navegador viejo) —
      // fallback: input readonly seleccionable para copiar manualmente.
      setClipboardFailed(true);
    }
  }

  /** T2.0 — mismo contrato de copia para el link de acceso, estado propio. */
  async function handleCopyAccess() {
    if (!info.accessLink) {
      return;
    }
    try {
      await navigator.clipboard.writeText(info.accessLink);
      setAccessClipboardFailed(false);
      setAccessCopied(true);
      if (accessTimer.current !== null) {
        clearTimeout(accessTimer.current);
      }
      accessTimer.current = setTimeout(() => setAccessCopied(false), 2500);
    } catch {
      setAccessClipboardFailed(true);
    }
  }

  return (
    <div className="mb-4 rounded-lg border-2 border-amber-300 bg-amber-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-semibold text-amber-900">
            Enlace de onboarding — {info.nombreCompleto} ({info.email})
          </div>
          {info.enviado ? (
            <p data-testid="enlace-enviado" className="mt-1 font-medium text-green-800 text-sm">
              Le enviamos el enlace a {info.email}. Te lo dejamos aquí por si te lo pide: no se
              volverá a mostrar.
            </p>
          ) : (
            <p data-testid="enlace-no-enviado" className="mt-1 font-medium text-amber-900 text-sm">
              No pudimos enviar el correo. Copia el enlace y entrégaselo: por seguridad no se
              volverá a mostrar.
            </p>
          )}
          <p className="mt-1 text-amber-700 text-xs">
            Expira: {new Date(info.expiresAt).toLocaleString('es-CL')}
          </p>
        </div>
        <Button variant="link" size="inline" onClick={onDismiss} className="text-xs">
          Ocultar
        </Button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        {clipboardFailed ? (
          <input
            type="text"
            readOnly
            value={info.link}
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-neutral-900 text-xs"
          />
        ) : (
          <div className="flex-1 overflow-x-auto rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-neutral-900 text-xs">
            {info.link}
          </div>
        )}
        <Button variant="primary" size="sm" onClick={() => void handleCopy()} className="shrink-0">
          <Copy className="h-3 w-3" aria-hidden />
          {copied ? 'Copiado ✓' : 'Copiar enlace'}
        </Button>
      </div>

      {/* T2.0 — link de acceso. Va segundo porque el orden de uso es: primero
          define su contraseña (esto verifica su email), después abre el alta.
          Sin él, el aprobado no tiene forma de autenticarse y el link de
          arriba le devuelve 403 `email_not_verified`. */}
      {info.accessLink && (
        <div className="mt-4 border-amber-200 border-t pt-3">
          <div className="font-medium text-amber-900 text-sm">
            Paso 1 — enlace de acceso (define su contraseña)
          </div>
          <p className="mt-0.5 text-amber-800 text-xs">
            Envíale primero este enlace: al usarlo define su contraseña y queda verificado su
            correo. Recién después podrá abrir el enlace de alta de arriba.
          </p>
          <div className="mt-2 flex items-center gap-2">
            {accessClipboardFailed ? (
              <input
                type="text"
                readOnly
                value={info.accessLink}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-neutral-900 text-xs"
              />
            ) : (
              <div className="flex-1 overflow-x-auto rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-neutral-900 text-xs">
                {info.accessLink}
              </div>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleCopyAccess()}
              className="shrink-0"
            >
              <Copy className="h-3 w-3" aria-hidden />
              {accessCopied ? 'Copiado ✓' : 'Copiar enlace de acceso'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
