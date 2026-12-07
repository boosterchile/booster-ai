import {
  type OrganizacionStakeholder,
  STAKEHOLDER_ORG_TYPE_LABEL,
  type StakeholderOrgType,
  ensureRutHasDash,
  rutSchema,
} from '@booster-ai/shared-schemas';
import { Button, PressableArea } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Building2, Loader2, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { NombreMiembro } from '../components/NombreMiembro.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { IndicadoresNegocio } from '../components/admin/IndicadoresNegocio.js';
import { PendientesPanel } from '../components/admin/PendientesPanel.js';
import { PlatformAdminFrame } from '../components/admin/PlatformAdminFrame.js';
import { ApiError, api } from '../lib/api-client.js';

/**
 * /app/platform-admin — surface dedicada para operaciones de admin de
 * plataforma de Booster (no admin de empresa). Reemplaza la fricción de
 * "abrir DevTools y pegar un snippet" con botones reales.
 *
 * Audiencia: emails en `BOOSTER_PLATFORM_ADMIN_EMAILS` del backend.
 * El allowlist se valida server-side; si el user no está, los endpoints
 * devuelven 403 y la UI muestra error claro.
 *
 * Auth: `meRequirement="skip"` — sólo requiere Firebase auth, no requiere
 * que el user tenga membership ni empresa onboarded. Esto permite que el
 * admin (que típicamente no tiene empresa propia) entre directo sin pasar
 * por el flujo de onboarding.
 */

export function PlatformAdminRoute() {
  return <ProtectedRoute meRequirement="skip">{() => <PlatformAdminPage />}</ProtectedRoute>;
}

const ACCESOS: ReadonlyArray<{
  to:
    | '/app/platform-admin/signup-requests'
    | '/app/platform-admin/empresas'
    | '/app/platform-admin/personal'
    | '/app/platform-admin/teltonika'
    | '/app/platform-admin/flota'
    | '/app/platform-admin/solicitudes'
    | '/app/platform-admin/combustible'
    | '/app/platform-admin/desistimientos'
    | '/app/platform-admin/stakeholders'
    | '/app/platform-admin/matching'
    | '/app/platform-admin/observability'
    | '/app/platform-admin/site-settings'
    | '/app/platform-admin/configuracion-comercial'
    | '/app/platform-admin/mandato-cobro'
    | '/app/platform-admin/impersonar'
    | '/app/platform-admin/observatorio';
  title: string;
  desc: string;
  testId: string;
}> = [
  {
    to: '/app/platform-admin/signup-requests',
    title: 'Solicitudes de registro',
    desc: 'Aprueba una solicitud o emite un enlace de alta de un solo uso.',
    testId: 'signup-requests-link',
  },
  {
    to: '/app/platform-admin/empresas',
    title: 'Empresas',
    desc: 'Crea una empresa, que queda activa, e invita a quien la va a operar.',
    testId: 'empresas-link',
  },
  {
    to: '/app/platform-admin/personal',
    title: 'Personal de Booster',
    desc: 'Da de alta a otra persona de Booster con acceso a este panel y genera su código de activación.',
    testId: 'personal-booster-link',
  },
  {
    to: '/app/platform-admin/teltonika',
    title: 'Teltonika',
    desc: 'Carga el vehículo de una empresa de transportes o escribe el IMEI si ella ya lo cargó.',
    testId: 'teltonika-link',
  },
  {
    to: '/app/platform-admin/flota',
    title: 'Flota',
    desc: 'Los vehículos de todas las empresas en el mapa, con su equipo, lo que leen por CAN y sus certificados.',
    testId: 'flota-link',
  },
  {
    to: '/app/platform-admin/solicitudes',
    title: 'Solicitudes a Booster',
    desc: 'Lo que las empresas piden a Booster, como configurar el equipo para que envíe combustible.',
    testId: 'solicitudes-booster-link',
  },
  {
    to: '/app/platform-admin/combustible',
    title: 'Revisión de combustible',
    desc: 'El análisis de combustible de cada camión: bajas sin confirmar, capacidad a revisar y cargas que no calzan.',
    testId: 'combustible-link',
  },
  {
    to: '/app/platform-admin/desistimientos',
    title: 'Desistimientos',
    desc: 'Los transportistas que desistieron tarde o no se presentaron: acreditar o rechazar su causa y ver las empresas suspendidas.',
    testId: 'desistimientos-link',
  },
  {
    to: '/app/platform-admin/stakeholders',
    title: 'Organizaciones stakeholder',
    desc: 'Reguladores, gremios y observatorios. No operan en el marketplace.',
    testId: 'stakeholders-link',
  },
  {
    to: '/app/platform-admin/observatorio',
    title: 'Observatorio urbano',
    desc: 'Flujos, emisiones y orígenes-destinos agregados por región (piloto Coquimbo).',
    testId: 'observatorio-link',
  },
  {
    to: '/app/platform-admin/matching',
    title: 'Algoritmo de asignación',
    desc: 'Compara un algoritmo nuevo sobre viajes reales antes de activarlo.',
    testId: 'matching-backtest-link',
  },
  {
    to: '/app/platform-admin/observability',
    title: 'Observabilidad',
    desc: 'Costos, salud técnica y forecast de la plataforma.',
    testId: 'observability-dashboard-link',
  },
  {
    to: '/app/platform-admin/site-settings',
    title: 'Configuración del sitio',
    desc: 'Marca y textos del sitio. Los cambios aplican sin redeploy.',
    testId: 'site-settings-link',
  },
  {
    to: '/app/platform-admin/configuracion-comercial',
    title: 'Configuración comercial',
    desc: 'Comisiones por tipo de carga, precios de servicios en UF y financiamiento. Rigen para cargas nuevas sin redeploy.',
    testId: 'configuracion-comercial-link',
  },
  {
    to: '/app/platform-admin/mandato-cobro',
    title: 'Mandato de cobro',
    desc: 'Conciliación de cobros al generador y pagos al transportista, con su evidencia y el float de terceros.',
    testId: 'mandato-cobro-link',
  },
  {
    to: '/app/platform-admin/impersonar',
    title: 'Entrar como un usuario',
    desc: 'Impersonación auditada para ver la plataforma con la sesión de un cliente.',
    testId: 'impersonar-link',
  },
];

function PlatformAdminPage() {
  return (
    <PlatformAdminFrame volver={{ to: '/login', label: 'Volver al login' }}>
      <h1 className="font-bold text-3xl text-neutral-900 tracking-tight">
        Operaciones de plataforma
      </h1>
      <p className="mt-2 max-w-2xl text-neutral-600 text-sm">
        Lo que espera a alguien de Booster, cómo va la plataforma y cada función del panel.
      </p>
      <PendientesPanel />
      <IndicadoresNegocio />
      <ul className="mt-6 space-y-3">
        {ACCESOS.map((acceso) => (
          <li key={acceso.to}>
            <Link
              to={acceso.to}
              data-testid={acceso.testId}
              className="flex items-center justify-between gap-4 rounded-lg border border-neutral-200 bg-white p-4 transition hover:border-primary-300"
            >
              <span>
                <span className="block font-semibold text-neutral-900">{acceso.title}</span>
                <span className="mt-1 block text-neutral-600 text-sm">{acceso.desc}</span>
              </span>
              <ArrowRight className="h-5 w-5 shrink-0 text-neutral-400" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </PlatformAdminFrame>
  );
}

export function PlatformAdminStakeholdersRoute() {
  return (
    <ProtectedRoute meRequirement="skip">
      {() => (
        <PlatformAdminFrame volver={{ to: '/app/platform-admin', label: 'Volver' }}>
          <StakeholderOrgsSection />
        </PlatformAdminFrame>
      )}
    </ProtectedRoute>
  );
}

// ---------------------------------------------------------------------------
// Sección: Organizaciones stakeholder (ADR-034)
// ---------------------------------------------------------------------------

interface StakeholderOrgsListResponse {
  organizations: OrganizacionStakeholder[];
}

function StakeholderOrgsSection() {
  const [orgs, setOrgs] = useState<OrganizacionStakeholder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [creandoCorfo, setCreandoCorfo] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshTick es un trigger de refresh intencional (handleCreated lo incrementa); el efecto no lo lee, pero debe re-ejecutarse cuando cambia.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .get<StakeholderOrgsListResponse>('/admin/stakeholder-orgs')
      .then((res) => {
        if (cancelled) {
          return;
        }
        setOrgs(res.organizations);
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        const msg =
          err instanceof ApiError ? `${err.status}: ${err.message}` : (err as Error).message;
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  function handleCreated() {
    setShowCreate(false);
    setRefreshTick((t) => t + 1);
  }

  async function crearCorfo() {
    setCreandoCorfo(true);
    setError(null);
    try {
      await api.post('/admin/stakeholder-orgs', {
        nombre_legal: 'Corfo',
        tipo: 'regulador',
      });
      setRefreshTick((t) => t + 1);
    } catch (err) {
      const msg =
        err instanceof ApiError ? `${err.status}: ${err.message}` : (err as Error).message;
      setError(msg);
    } finally {
      setCreandoCorfo(false);
    }
  }

  return (
    <section className="mt-8 rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      {/* flex-wrap: a 320 px los botones bajan en vez de forzar scroll
          horizontal (WCAG 1.4.10, T10-11). */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-primary-700" aria-hidden />
          <div>
            <h2 className="font-semibold text-neutral-900">Organizaciones stakeholder</h2>
            <p className="mt-1 max-w-2xl text-neutral-600 text-sm">
              Reguladores, gremios, observatorios académicos, ONGs y departamentos ESG corporativos.
              No son empresas del marketplace: no publican ni transportan cargas. Reciben datos
              agregados (k-anonimidad ≥ 5). Alta solo desde aquí (ADR-034).
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-2">
          <Button
            variant="secondary"
            type="button"
            onClick={() => void crearCorfo()}
            disabled={
              creandoCorfo || orgs.some((o) => o.nombre_legal.trim().toLowerCase() === 'corfo')
            }
            data-testid="stakeholder-crear-corfo"
          >
            {creandoCorfo ? 'Creando Corfo…' : 'Crear Corfo'}
          </Button>
          <Button
            variant="primary"
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            data-testid="stakeholder-org-create-toggle"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {showCreate ? 'Cancelar' : 'Crear organización'}
          </Button>
        </div>
      </div>

      {showCreate && <CreateStakeholderOrgForm onCreated={handleCreated} />}

      <div className="mt-4">
        {loading && (
          <div className="inline-flex items-center gap-2 text-neutral-500 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Cargando organizaciones…
          </div>
        )}
        {error && (
          <div className="rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm">
            {error}
          </div>
        )}
        {!loading && !error && orgs.length === 0 && (
          <p className="text-neutral-500 text-sm">
            No hay organizaciones stakeholder todavía. Crea la primera con el botón de arriba.
          </p>
        )}
        {!loading && !error && orgs.length > 0 && (
          <ul className="divide-y divide-neutral-100">
            {orgs.map((org) => (
              <StakeholderOrgRow key={org.id} org={org} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Fila expandible de una organización stakeholder. Muestra resumen
 * compacto + on-click expande a panel con lista de miembros + form de
 * invitación. Cada panel se monta lazy (no carga miembros hasta que el
 * admin expande).
 */
interface StakeholderOrgMember {
  membership_id: string;
  user_id: string;
  rut: string | null;
  email: string;
  full_name: string | null;
  status: 'pendiente_invitacion' | 'activa' | 'suspendida' | 'removida';
  is_pending: boolean;
  invitado_en: string;
  unido_en: string | null;
}

interface StakeholderOrgDetailResponse extends OrganizacionStakeholder {
  miembros: StakeholderOrgMember[];
}

function StakeholderOrgRow({ org }: { org: OrganizacionStakeholder }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <li className="py-3" data-testid={`stakeholder-org-row-${org.id}`}>
      <PressableArea
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-start justify-between gap-3 transition hover:bg-neutral-50"
        aria-expanded={expanded}
        aria-controls={`stakeholder-org-detail-${org.id}`}
        data-testid={`stakeholder-org-toggle-${org.id}`}
      >
        <div>
          <div className="font-medium text-neutral-900">{org.nombre_legal}</div>
          <div className="mt-0.5 text-neutral-500 text-xs">
            {STAKEHOLDER_ORG_TYPE_LABEL[org.tipo]}
            {org.region_ambito && ` · ${org.region_ambito}`}
            {org.sector_ambito && ` · ${org.sector_ambito}`}
            {org.eliminado_en && ' · ELIMINADA'}
          </div>
        </div>
        <div className="flex items-center gap-2 text-neutral-600 text-xs">
          {new Date(org.creado_en).toLocaleDateString('es-CL')}
          <span aria-hidden>{expanded ? '▾' : '▸'}</span>
        </div>
      </PressableArea>

      {expanded && !org.eliminado_en && (
        <div
          id={`stakeholder-org-detail-${org.id}`}
          className="mt-3 ml-1 border-neutral-100 border-l-2 pl-4"
        >
          <StakeholderOrgMembersPanel orgId={org.id} />
        </div>
      )}
    </li>
  );
}

/**
 * Resultado de una invitación. Vive en el panel y no en el formulario: el
 * formulario se cierra al invitar y el panel se recarga, y el código de
 * activación se entrega SOLO por esta pantalla (no hay correo).
 */
type ResultadoInvitacion = { tipo: 'codigo'; codigo: string } | { tipo: 'vinculo'; aviso: string };

function StakeholderOrgMembersPanel({ orgId }: { orgId: string }) {
  const [detail, setDetail] = useState<StakeholderOrgDetailResponse | null>(null);
  const [resultado, setResultado] = useState<ResultadoInvitacion | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshTick es un trigger de refresh intencional (handleInvited lo incrementa); el efecto no lo lee, pero debe re-ejecutarse cuando cambia.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .get<StakeholderOrgDetailResponse>(`/admin/stakeholder-orgs/${orgId}`)
      .then((res) => {
        if (cancelled) {
          return;
        }
        setDetail(res);
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        const msg =
          err instanceof ApiError ? `${err.status}: ${err.message}` : (err as Error).message;
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, refreshTick]);

  function handleInvited(r: ResultadoInvitacion) {
    setResultado(r);
    setShowInvite(false);
    setRefreshTick((t) => t + 1);
  }

  if (loading) {
    return (
      <div className="inline-flex items-center gap-2 text-neutral-500 text-xs">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
        Cargando miembros…
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-xs">
        {error}
      </div>
    );
  }

  if (!detail) {
    return null;
  }

  return (
    <div data-testid={`stakeholder-org-members-${orgId}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium text-neutral-700 text-xs">
          Miembros ({detail.miembros.length})
        </span>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          onClick={() => {
            setResultado(null);
            setShowInvite((v) => !v);
          }}
          data-testid={`stakeholder-org-invite-toggle-${orgId}`}
        >
          <Plus className="h-3 w-3" aria-hidden />
          {showInvite ? 'Cancelar' : 'Invitar miembro'}
        </Button>
      </div>

      {showInvite && <InviteStakeholderMemberForm orgId={orgId} onInvited={handleInvited} />}

      {/* WCAG 4.1.3 (T10-11): región viva (`<output>`, rol status) presente
          desde antes, para que el lector de pantalla anuncie el resultado de
          la invitación. */}
      <output className="block">
        {resultado?.tipo === 'vinculo' && (
          <span className="mb-2 block text-neutral-800 text-xs" data-testid="stakeholder-vinculo">
            {resultado.aviso}
          </span>
        )}
        {resultado?.tipo === 'codigo' && (
          <span className="mb-2 block text-neutral-800 text-xs" data-testid="stakeholder-codigo">
            Código de activación: <span className="font-mono text-base">{resultado.codigo}</span>.
            La persona lo usa en Activar cuenta, con su RUT, y elige su clave. Después entra como
            stakeholder y ve las zonas agregadas y el mapa de funcionalidades. El código no es la
            contraseña.
          </span>
        )}
      </output>

      {detail.miembros.length === 0 ? (
        <p className="text-neutral-500 text-xs">
          Esta organización todavía no tiene miembros. Invita al primero con el botón de arriba.
        </p>
      ) : (
        <ul className="space-y-1">
          {detail.miembros.map((m) => (
            <li
              key={m.membership_id}
              className="flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-2 py-1.5 text-xs"
            >
              <div className="min-w-0">
                {m.status === 'activa' ? (
                  <>
                    <NombreMiembro nombre={m.full_name} pendiente={false} />
                    <div className="text-neutral-500">
                      {m.rut && <span className="font-mono">{m.rut}</span>}
                      {m.email && <span className="ml-2">{m.email}</span>}
                    </div>
                  </>
                ) : (
                  <NombreMiembro nombre={m.full_name} pendiente rut={m.rut} />
                )}
              </div>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 font-medium text-[10px] uppercase tracking-wide ${
                  m.status === 'activa'
                    ? 'bg-success-50 text-success-700'
                    : m.status === 'pendiente_invitacion'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {m.status === 'pendiente_invitacion' ? 'pendiente' : m.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface InviteFormState {
  rut: string;
  email: string;
  full_name: string;
}

function InviteStakeholderMemberForm({
  orgId,
  onInvited,
}: {
  orgId: string;
  onInvited: (r: ResultadoInvitacion) => void;
}) {
  const [form, setForm] = useState<InviteFormState>({ rut: '', email: '', full_name: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const rutNormalizado = ensureRutHasDash(form.rut);
    if (!rutSchema.safeParse(rutNormalizado).success) {
      setError('RUT inválido (ej: 76.274.900-9)');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<{
        codigo_activacion: string | null;
        vinculo?: string;
        status?: string;
      }>(`/admin/stakeholder-orgs/${orgId}/invitar`, {
        rut: rutNormalizado,
        email: form.email,
        full_name: form.full_name,
      });
      setForm({ rut: '', email: '', full_name: '' });
      if (res.codigo_activacion) {
        onInvited({ tipo: 'codigo', codigo: res.codigo_activacion });
      } else {
        onInvited({
          tipo: 'vinculo',
          aviso:
            'Solicitud registrada. Se sumará a tu equipo cuando acepte. Pronto podrá hacerlo desde Booster; por ahora, avísale tú.',
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'already_member') {
        setError('Este RUT ya es miembro de la organización.');
      } else {
        const msg =
          err instanceof ApiError ? `${err.status}: ${err.message}` : (err as Error).message;
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mb-3 grid grid-cols-1 gap-2 rounded-md border border-neutral-200 bg-white p-3 sm:grid-cols-3"
      data-testid={`stakeholder-org-invite-form-${orgId}`}
    >
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-xs">RUT</span>
        <input
          type="text"
          value={form.rut}
          onChange={(e) => setForm({ ...form, rut: e.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1 text-xs focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="12.345.678-5"
          data-testid={`stakeholder-org-invite-rut-${orgId}`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-xs">Email</span>
        <input
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1 text-xs focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="usuario@dominio.cl"
          data-testid={`stakeholder-org-invite-email-${orgId}`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-xs">Nombre completo</span>
        <input
          type="text"
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1 text-xs focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="Nombre completo"
          data-testid={`stakeholder-org-invite-name-${orgId}`}
        />
      </label>
      {error && (
        <div className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-xs sm:col-span-3">
          {error}
        </div>
      )}
      <div className="sm:col-span-3">
        <Button
          variant="primary"
          size="sm"
          type="submit"
          disabled={submitting || !form.rut || !form.email || !form.full_name}
          data-testid={`stakeholder-org-invite-submit-${orgId}`}
        >
          {submitting ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Invitando…
            </>
          ) : (
            'Crear usuario'
          )}
        </Button>
      </div>
    </form>
  );
}

interface CreateStakeholderOrgFormState {
  nombre_legal: string;
  tipo: StakeholderOrgType;
  region_ambito: string;
  sector_ambito: string;
}

function CreateStakeholderOrgForm({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState<CreateStakeholderOrgFormState>({
    nombre_legal: '',
    tipo: 'observatorio_academico',
    region_ambito: '',
    sector_ambito: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/admin/stakeholder-orgs', {
        nombre_legal: form.nombre_legal,
        tipo: form.tipo,
        region_ambito: form.region_ambito.trim() === '' ? null : form.region_ambito.trim(),
        sector_ambito: form.sector_ambito.trim() === '' ? null : form.sector_ambito.trim(),
      });
      onCreated();
    } catch (err) {
      const msg =
        err instanceof ApiError ? `${err.status}: ${err.message}` : (err as Error).message;
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  const tipos: StakeholderOrgType[] = [
    'regulador',
    'gremio',
    'observatorio_academico',
    'ong',
    'corporativo_esg',
  ];

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-neutral-200 bg-neutral-50 p-4 sm:grid-cols-2"
      data-testid="stakeholder-org-create-form"
    >
      <label className="flex flex-col gap-1 sm:col-span-2">
        <span className="font-medium text-neutral-700 text-sm">Nombre legal</span>
        <input
          type="text"
          required
          minLength={3}
          maxLength={200}
          value={form.nombre_legal}
          onChange={(e) => setForm({ ...form, nombre_legal: e.target.value })}
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="Ej: Observatorio Logístico UC"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-sm">Tipo</span>
        <select
          value={form.tipo}
          onChange={(e) => setForm({ ...form, tipo: e.target.value as StakeholderOrgType })}
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
        >
          {tipos.map((t) => (
            <option key={t} value={t}>
              {STAKEHOLDER_ORG_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-sm">
          Región ámbito <span className="text-neutral-600 text-xs">(opcional, ISO 3166-2:CL)</span>
        </span>
        <input
          type="text"
          value={form.region_ambito}
          onChange={(e) => setForm({ ...form, region_ambito: e.target.value.toUpperCase() })}
          maxLength={50}
          pattern="^CL-[A-Z]{2,3}$"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="Ej: CL-RM"
        />
      </label>
      <label className="flex flex-col gap-1 sm:col-span-2">
        <span className="font-medium text-neutral-700 text-sm">
          Sector ámbito <span className="text-neutral-600 text-xs">(opcional, slug)</span>
        </span>
        <input
          type="text"
          value={form.sector_ambito}
          onChange={(e) =>
            setForm({ ...form, sector_ambito: e.target.value.toLowerCase().replace(/\s+/g, '-') })
          }
          maxLength={100}
          pattern="^[a-z0-9-]+$"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="Ej: transporte-carga"
        />
      </label>
      {error && (
        <div className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm sm:col-span-2">
          {error}
        </div>
      )}
      <div className="sm:col-span-2">
        <Button
          variant="primary"
          type="submit"
          disabled={submitting}
          data-testid="stakeholder-org-create-submit"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Creando…
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden />
              Crear organización
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
