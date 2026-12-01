import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { ArrowRight, Inbox, Plus, Waypoints } from 'lucide-react';
import { EmptyState } from '../components/EmptyState.js';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { MisDesistimientos } from '../components/desistimiento/MisDesistimientos.js';
import { CifraHuella, type Presentacion } from '../components/huella/CifraHuella.js';
import { useFeatureFlags } from '../hooks/use-feature-flags.js';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import { VISTAS_VIAJES, type VistaViajes } from '../lib/vistas-viajes.js';
import { PanelLiquidaciones } from './liquidaciones.js';
import {
  OrigenDelViaje,
  type Servicio,
  ServiciosEnCurso,
  useServiciosEnCurso,
  vistaDeServicio,
} from './servicios.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

const ETIQUETA: Record<VistaViajes, string> = {
  hoy: 'Hoy',
  proximos: 'Próximos',
  entregados: 'Entregados',
  pagos: 'Pagos',
};

interface Entregado extends Omit<Servicio, 'status'> {
  status: 'entregado';
  delivered_at: string | null;
  huella: { kg_co2e: string; presentacion: Presentacion } | null;
}

/**
 * `/app/viajes` — los viajes del transportista en una sola pantalla
 * (`.specs/frente5-fusion-pantallas` §3): los de Booster Spot y los propios
 * en una lista, con las vistas Hoy, Próximos, Entregados y Pagos. Reemplaza
 * a Servicios y a Liquidaciones como pantallas; Rutas es una acción.
 */
export function ViajesRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => (ctx.kind === 'onboarded' ? <ViajesPage me={ctx.me} /> : null)}
    </ProtectedRoute>
  );
}

function ViajesPage({ me }: { me: MeOnboarded }) {
  const empresa = me.active_membership?.empresa;
  const isCarrier = empresa?.is_transportista ?? false;
  const flags = flagsDe(me);
  const { flags: banderas } = useFeatureFlags();
  // Pagos es de Booster Spot y de quien ve la plata, como antes la pestaña.
  const vePagos = isCarrier && flags.verFinanzas && flags.ofertasCarga;
  const pedida = (useSearch({ strict: false }) as { vista?: VistaViajes }).vista ?? 'hoy';
  const vista: VistaViajes = pedida === 'pagos' && !vePagos ? 'hoy' : pedida;

  const enCurso = useServiciosEnCurso(isCarrier).data;
  const ahora = new Date();
  const cuenta = (v: 'hoy' | 'proximos') =>
    enCurso ? enCurso.filter((s) => vistaDeServicio(s, ahora) === v).length : null;
  const vistas = VISTAS_VIAJES.filter((v) => v !== 'pagos' || vePagos);

  return (
    <Layout me={me} title="Viajes">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-bold text-2xl text-neutral-900 tracking-tight sm:text-3xl">Viajes</h1>
          <p className="mt-1 text-neutral-600 text-sm">
            {flags.ofertasCarga
              ? 'Los viajes de Booster Spot y los propios, en una sola lista.'
              : 'Tus viajes propios, en una sola lista.'}
          </p>
        </div>
        {isCarrier && (
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            {banderas.rutas_api_activada && (
              <Link
                to="/app/rutas"
                data-testid="viajes-rutas"
                className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 py-2 font-medium text-neutral-800 text-sm hover:bg-neutral-50"
              >
                <Waypoints className="h-4 w-4" aria-hidden />
                Juntar en una ruta
              </Link>
            )}
            {flags.asignar && (
              <Link
                to="/app/viajes-propios/nuevo"
                data-testid="viajes-nuevo-propio"
                className="inline-flex items-center gap-2 rounded-md bg-primary-600 px-3 py-2 font-medium text-sm text-white hover:bg-primary-700"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Nuevo viaje propio
              </Link>
            )}
          </div>
        )}
      </div>

      {!isCarrier && (
        <output className="mt-6 block rounded-md border border-warning-500/30 bg-warning-50 p-4 text-sm text-warning-700">
          Tu empresa <strong>{empresa?.legal_name}</strong> no opera como transportista, así que no
          tiene viajes asignados.
        </output>
      )}

      {isCarrier && (
        <>
          <nav aria-label="Vistas de Viajes" className="mt-6">
            <ul className="flex flex-wrap gap-2">
              {vistas.map((v) => {
                const n = v === 'hoy' || v === 'proximos' ? cuenta(v) : null;
                const activa = v === vista;
                return (
                  <li key={v}>
                    <Link
                      to="/app/viajes"
                      search={v === 'hoy' ? {} : { vista: v }}
                      aria-current={activa ? 'page' : undefined}
                      data-testid={`viajes-vista-${v}`}
                      className={
                        activa
                          ? 'inline-flex items-center rounded-md border border-primary-600 bg-primary-50 px-3 py-2 font-medium text-primary-800 text-sm'
                          : 'inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-2 font-medium text-neutral-800 text-sm hover:bg-neutral-50'
                      }
                      style={{ minHeight: 'var(--touch-min)' }}
                    >
                      {ETIQUETA[v]}
                      {n !== null && n > 0 ? ` · ${n}` : ''}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-2">
            {(vista === 'hoy' || vista === 'proximos') && (
              <ServiciosEnCurso me={me} vista={vista} ahora={ahora} />
            )}
            {vista === 'entregados' && <Entregados />}
            {vista === 'pagos' && (
              <div className="mt-6">
                <PanelLiquidaciones me={me} />
                {/* D3: Cobra hoy no tiene pestaña; queda este enlace. */}
                <p className="mt-6 text-neutral-600 text-sm">
                  ¿Necesitas el pago antes?{' '}
                  <Link
                    to="/app/cobra-hoy/historial"
                    data-testid="viajes-cobra-hoy"
                    className="font-medium text-primary-700 underline"
                  >
                    Ver Cobra hoy
                  </Link>
                </p>
              </div>
            )}
          </div>

          {/* ADR-095 §4: los desistimientos de la empresa y su respaldo. */}
          {vista === 'hoy' && flags.asignar && flags.ofertasCarga && <MisDesistimientos />}
        </>
      )}
    </Layout>
  );
}

const fechaEntrega = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Santiago',
});

/** Los últimos viajes entregados, cada uno con su huella y su sello. */
function Entregados() {
  const scope = useEmpresaScope();
  const q = useQuery({
    queryKey: scope.key('assignments', 'entregados'),
    queryFn: async () =>
      (await api.get<{ assignments: Entregado[] }>('/assignments?estado=entregados', scope.init))
        .assignments,
  });

  if (q.isLoading) {
    return <div className="mt-10 text-center text-neutral-500 text-sm">Cargando entregados…</div>;
  }
  if (q.isError) {
    return (
      <div
        role="alert"
        className="mt-6 rounded-md border border-danger-500/30 bg-danger-50 p-4 text-danger-700 text-sm"
      >
        No pudimos cargar tus viajes entregados. Intenta de nuevo en unos segundos.
      </div>
    );
  }
  const entregados = q.data ?? [];
  if (entregados.length === 0) {
    return (
      <div className="mt-10">
        <EmptyState
          icon={<Inbox className="h-10 w-10" aria-hidden />}
          title="Todavía no tienes viajes entregados"
          description="Cuando un viaje se entregue, queda aquí con su huella y su certificado."
        />
      </div>
    );
  }
  return (
    <ul className="mt-6 space-y-3" data-testid="viajes-entregados">
      {entregados.map((v) => (
        <li
          key={v.id}
          data-testid={`entregado-${v.id}`}
          className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono font-medium text-neutral-900 text-sm">
              {v.trip.tracking_code}
            </span>
            <div className="flex items-center gap-2">
              <OrigenDelViaje origenAlta={v.trip.origen_alta} />
              {v.vehicle?.plate && (
                <span className="rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs">
                  {v.vehicle.plate}
                </span>
              )}
            </div>
          </div>
          <p className="mt-2 text-neutral-900 text-sm">
            {v.trip.origin.address_raw} → {v.trip.destination.address_raw}
          </p>
          <p className="mt-1 text-neutral-600 text-sm">
            {v.delivered_at
              ? `Entregado el ${fechaEntrega.format(new Date(v.delivered_at))}`
              : 'Entregado'}
            {v.driver?.full_name ? ` · ${v.driver.full_name}` : ''}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-neutral-100 border-t pt-3">
            {v.huella ? (
              <CifraHuella
                valor={v.huella.kg_co2e}
                presentacion={v.huella.presentacion}
                className="text-neutral-900 text-sm"
              />
            ) : (
              <span className="text-neutral-500 text-sm">Sin huella calculada</span>
            )}
            <Link
              to="/app/asignaciones/$id"
              params={{ id: v.id }}
              className="inline-flex items-center gap-1 font-medium text-primary-700 text-sm hover:underline"
            >
              Ver resultado
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}
