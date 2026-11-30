import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from '@tanstack/react-router';
import { ArrowRight, Inbox, MapPin, Truck, UserPlus, UserRound } from 'lucide-react';
import { EmptyState } from '../components/EmptyState.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

export interface Servicio {
  id: string;
  /** `cancelado` solo llega si lo canceló el generador hace poco (ver API). */
  status: 'asignado' | 'recogido' | 'cancelado';
  accepted_at: string | null;
  picked_up_at: string | null;
  agreed_price_clp: number | null;
  /** `null` = nadie va a manejar esta carga todavía. Es el dato central acá. */
  driver: { user_id: string; full_name: string | null } | null;
  vehicle: { id: string; plate: string | null } | null;
  /** editar-anular-cargas §6.11: quién canceló, por qué y cuándo (null si no aplica). */
  cancelacion?: { por_actor: string; razon: string | null; en: string | null } | null;
  trip: {
    id: string;
    tracking_code: string;
    status: string;
    /** Viaje propio o de Booster Spot. Opcional: un API anterior no lo manda. */
    origen_alta?: string;
    origin: { address_raw: string; region_code: string | null };
    destination: { address_raw: string; region_code: string | null };
    cargo_type: string;
    cargo_weight_kg: number | null;
    pickup_window_start: string | null;
    pickup_window_end: string | null;
    /** editar-anular-cargas §6.11: hay un cambio del generador sin responder. */
    cambio_pendiente?: { existe: true; creado_en: string | null } | null;
  };
}

/**
 * Los viajes en curso del transportista: las cargas que aceptó y sus viajes
 * propios. Desde `.specs/frente5-fusion-pantallas` §3 son las vistas «Hoy» y
 * «Próximos» de `/app/viajes`; `/app/servicios` redirige ahí.
 *
 * **Por qué existe.** Aceptar una oferta crea la asignación con
 * `conductor_id = NULL`, y la pantalla que lo setea (`/app/asignaciones/:id`)
 * no estaba en el menú: los únicos dos enlaces de toda la app salían de Cobra
 * Hoy y Liquidaciones, dos pantallas de plata. Resultado medido en producción
 * el 2026-08-03: **0 asignaciones con conductor**, con 1 activa. Sin
 * `conductor_id`, `POST /assignments/:id/driver-position` rechaza el GPS y el
 * dashboard del conductor muestra vacío aunque haya activado bien su cuenta.
 *
 * Por eso el trabajo principal de esta pantalla no es listar: es que un
 * servicio **sin conductor se vea como un problema** y tenga la acción al lado.
 */
/** `/app/servicios`: dirección anterior; lleva a Viajes. */
export function ServiciosRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => (ctx.kind === 'onboarded' ? <Navigate to="/app/viajes" replace /> : null)}
    </ProtectedRoute>
  );
}

export type VistaEnCurso = 'hoy' | 'proximos';

const diaEnSantiago = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * En qué vista va un viaje en curso. «Próximos» es solo lo que se retira
 * después de hoy (hora de Santiago); lo ya retirado, lo cancelado y lo que no
 * tiene ventana de retiro es de hoy, porque pide atención ahora.
 */
export function vistaDeServicio(s: Servicio, ahora: Date): VistaEnCurso {
  if (s.status !== 'asignado' || !s.trip.pickup_window_start) {
    return 'hoy';
  }
  const retiro = diaEnSantiago.format(new Date(s.trip.pickup_window_start));
  return retiro > diaEnSantiago.format(ahora) ? 'proximos' : 'hoy';
}

/** Los viajes en curso de la empresa. Varias vistas comparten esta lectura. */
export function useServiciosEnCurso(isCarrier: boolean) {
  const scope = useEmpresaScope();
  return useQuery({
    queryKey: scope.key('assignments', 'empresa'),
    enabled: isCarrier,
    // El despachador deja esta pestaña abierta mientras opera; 30 s es el
    // mismo ritmo que /app/ofertas.
    refetchInterval: 30_000,
    queryFn: async () =>
      (await api.get<{ assignments: Servicio[] }>('/assignments', scope.init)).assignments,
  });
}

/** Lista de viajes en curso. Sin `vista` muestra todos. */
export function ServiciosEnCurso({
  me,
  vista,
  ahora = new Date(),
}: { me: MeOnboarded; vista?: VistaEnCurso; ahora?: Date }) {
  const empresa = me.active_membership?.empresa;
  const isCarrier = empresa?.is_transportista ?? false;
  const serviciosQ = useServiciosEnCurso(isCarrier);

  // Los servicios con un cambio sin responder van primero: bloquean la recogida
  // hasta que alguien de la oficina responda (editar-anular-cargas §9).
  const servicios = [...(serviciosQ.data ?? [])]
    .filter((s) => vista === undefined || vistaDeServicio(s, ahora) === vista)
    .sort(
      (a, b) => Number(Boolean(b.trip.cambio_pendiente)) - Number(Boolean(a.trip.cambio_pendiente)),
    );
  // Un servicio cancelado ya no se despacha: no cuenta como «sin conductor».
  const sinConductor = servicios.filter((s) => !s.driver && !esCancelado(s)).length;

  return (
    <div data-testid="viajes-en-curso">
      {!isCarrier && (
        <output className="mt-6 block rounded-md border border-warning-500/30 bg-warning-50 p-4 text-sm text-warning-700">
          Tu empresa <strong>{empresa?.legal_name}</strong> no opera como transportista, así que no
          tiene servicios asignados.
        </output>
      )}

      {isCarrier && sinConductor > 0 && (
        // Resumen arriba: si el despachador entra y tiene 3 cargas sin
        // conductor, tiene que verlo sin scrollear.
        <output
          data-testid="resumen-sin-conductor"
          className="mt-6 block rounded-lg border border-warning-500/40 bg-warning-50 p-4 text-sm text-warning-800"
        >
          <strong>
            {sinConductor === 1
              ? 'Hay 1 servicio sin conductor asignado.'
              : `Hay ${sinConductor} servicios sin conductor asignado.`}
          </strong>{' '}
          Mientras no le asignes uno, el conductor no ve la carga en su teléfono y no podemos seguir
          el viaje por GPS.
        </output>
      )}

      {isCarrier && serviciosQ.isLoading && (
        <div className="mt-10 text-center text-neutral-500 text-sm">Cargando servicios…</div>
      )}

      {isCarrier && serviciosQ.isError && (
        <div
          role="alert"
          className="mt-6 rounded-md border border-danger-500/30 bg-danger-50 p-4 text-danger-700 text-sm"
        >
          No pudimos cargar tus servicios. Intenta de nuevo en unos segundos.
        </div>
      )}

      {isCarrier && !serviciosQ.isLoading && !serviciosQ.isError && servicios.length === 0 && (
        <div className="mt-10">
          <EmptyState
            icon={<Inbox className="h-10 w-10" aria-hidden />}
            title={
              vista === 'proximos'
                ? 'No tienes viajes para los próximos días'
                : 'No tienes viajes en curso'
            }
            description={
              flagsDe(me).ofertasCarga
                ? 'Cuando aceptes una oferta o registres un viaje propio, aparece aquí para que le asignes conductor y vehículo.'
                : 'Cuando registres un viaje propio, aparece aquí para que le asignes conductor y vehículo.'
            }
            {...(flagsDe(me).ofertasCarga
              ? {
                  action: (
                    <Link
                      to="/app/ofertas"
                      className="inline-flex items-center gap-2 rounded-md bg-primary-600 px-4 py-2 font-medium text-sm text-white hover:bg-primary-700"
                    >
                      Ver ofertas activas
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  ),
                }
              : {})}
          />
        </div>
      )}

      {isCarrier && servicios.length > 0 && (
        <ul className="mt-6 space-y-4">
          {servicios.map((s) => (
            <ServicioCard key={s.id} servicio={s} puedeAsignar={flagsDe(me).asignar} />
          ))}
        </ul>
      )}
    </div>
  );
}

function esCancelado(s: Servicio): boolean {
  return s.status === 'cancelado';
}

const fechaCancelacion = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Santiago',
});

function ServicioCard({
  servicio: s,
  puedeAsignar,
}: { servicio: Servicio; puedeAsignar: boolean }) {
  const precio =
    s.agreed_price_clp != null ? `$${s.agreed_price_clp.toLocaleString('es-CL')}` : null;
  const cancelado = esCancelado(s);

  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono font-medium text-neutral-900 text-sm">
          {s.trip.tracking_code}
        </span>
        <div className="flex items-center gap-2">
          <OrigenDelViaje origenAlta={s.trip.origen_alta} />
          {s.trip.cambio_pendiente && (
            <span
              data-testid="badge-cambio-pendiente"
              className="rounded-md bg-amber-100 px-2 py-0.5 font-semibold text-amber-900 text-xs"
            >
              Cambio pendiente
            </span>
          )}
          {s.vehicle?.plate && (
            <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs">
              <Truck className="h-3 w-3" aria-hidden />
              {s.vehicle.plate}
            </span>
          )}
          {cancelado ? (
            <span
              data-testid="badge-cancelado-generador"
              className="rounded-md bg-danger-50 px-2 py-0.5 font-semibold text-danger-700 text-xs"
            >
              Cancelado por el generador
            </span>
          ) : (
            <span className="rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs">
              {s.status === 'recogido' ? 'En ruta' : 'Por recoger'}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-1 text-sm">
        <div className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-success-700" aria-hidden />
          <span className="text-neutral-900">{s.trip.origin.address_raw}</span>
        </div>
        <div className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-danger-700" aria-hidden />
          <span className="text-neutral-900">{s.trip.destination.address_raw}</span>
        </div>
      </div>

      {precio && <p className="mt-2 text-neutral-600 text-sm">Acordado: {precio}</p>}

      <div className="mt-4 border-neutral-100 border-t pt-3">
        {cancelado ? (
          // Sin acciones operativas: el servicio ya no se despacha. El detalle
          // sigue disponible para leer qué pasó.
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-danger-700 text-sm">
              {s.cancelacion?.en
                ? `Cancelado el ${fechaCancelacion.format(new Date(s.cancelacion.en))}`
                : 'Cancelado'}
              {s.cancelacion?.razon ? `: ${s.cancelacion.razon}` : ''}
            </p>
            <Link
              to="/app/asignaciones/$id"
              params={{ id: s.id }}
              className="inline-flex items-center gap-1 font-medium text-primary-700 text-sm hover:underline"
            >
              Ver servicio
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        ) : s.driver ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-neutral-700 text-sm">
              <UserRound className="h-4 w-4 text-neutral-500" aria-hidden />
              {s.driver.full_name ?? 'Conductor asignado'}
            </span>
            <Link
              to="/app/asignaciones/$id"
              params={{ id: s.id }}
              className="inline-flex items-center gap-1 font-medium text-primary-700 text-sm hover:underline"
            >
              Ver servicio
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span
              data-testid={`sin-conductor-${s.id}`}
              className="inline-flex items-center gap-2 font-medium text-sm text-warning-800"
            >
              <UserPlus className="h-4 w-4" aria-hidden />
              Sin conductor asignado
            </span>
            {puedeAsignar ? (
              <Link
                to="/app/asignaciones/$id"
                params={{ id: s.id }}
                data-testid={`asignar-conductor-${s.id}`}
                className="inline-flex items-center gap-2 rounded-md bg-primary-600 px-3 py-2 font-medium text-sm text-white hover:bg-primary-700"
              >
                Asignar conductor
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            ) : (
              <Link
                to="/app/asignaciones/$id"
                params={{ id: s.id }}
                className="inline-flex items-center gap-1 font-medium text-primary-700 text-sm hover:underline"
              >
                Ver servicio
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** De dónde viene el viaje: propio o de Booster Spot. Sin dato no afirma nada. */
export function OrigenDelViaje({ origenAlta }: { origenAlta: string | undefined }) {
  if (origenAlta !== 'propio_transportista' && origenAlta !== 'marketplace') {
    return null;
  }
  return (
    <span
      data-testid="origen-viaje"
      className="rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs"
    >
      {origenAlta === 'propio_transportista' ? 'Viaje propio' : 'Booster Spot'}
    </span>
  );
}
