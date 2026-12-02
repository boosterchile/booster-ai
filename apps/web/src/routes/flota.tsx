import { PressableArea } from '@booster-ai/ui-components';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { MapPin, Navigation, Radio, Truck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ChileanPlate } from '../components/ChileanPlate.js';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { RelativeTime } from '../components/RelativeTime.js';
import { PanelFlota } from '../components/booster-fleet/panel-flota.js';
import { puedeVerBoosterFleet } from '../components/booster-fleet/use-panel.js';
import { FleetMap, type FleetMapVehicle } from '../components/map/FleetMap.js';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import { cuentaEstadoFlota, etiquetaDispositivo } from '../lib/estado-dispositivo.js';
import type { VistaFlota } from '../lib/vistas-flota.js';
import { PanelCumplimiento } from './cumplimiento.js';

const SIN_LECTURA = etiquetaDispositivo('sin_senal').toLowerCase();

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

interface FleetVehicleResponse {
  id: string;
  plate: string;
  type: string;
  teltonika_imei: string | null;
  status: 'activo' | 'mantenimiento' | 'retirado';
  position: {
    timestamp_device: string;
    latitude: number | null;
    longitude: number | null;
    speed_kmh: number | null;
    angle_deg: number | null;
  } | null;
}

/**
 * `/app/flota` — la flota en una sola pantalla
 * (`.specs/frente5-fusion-pantallas` §1). Quien ve el panel por severidad
 * (dueño y admin) tiene las vistas Combustible, Documentos, Mantenciones y
 * Mapa bajo las cifras; el resto de los roles entra al mapa y tiene además
 * Documentos, que es lo que ya veía. Vehículos y Conductores son listas que
 * se abren desde aquí.
 */
export function FlotaRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => (ctx.kind === 'onboarded' ? <PantallaFlota me={ctx.me} base="/app/flota" /> : null)}
    </ProtectedRoute>
  );
}

const ETIQUETA_VISTA: Record<VistaFlota, string> = {
  combustible: 'Combustible',
  documentos: 'Documentos',
  mantenciones: 'Mantenciones',
  mapa: 'Mapa',
};

/**
 * El botón del mapa no lleva «mapa» en su identificador: la regresión visual
 * oculta todo `data-testid` que lo contenga, y el botón tiene que salir en la
 * captura.
 */
const TESTID_VISTA: Record<VistaFlota, string> = {
  combustible: 'flota-vista-combustible',
  documentos: 'flota-vista-documentos',
  mantenciones: 'flota-vista-mantenciones',
  mapa: 'flota-vista-en-vivo',
};

/** Las vistas que tiene cada rol, con la primera como vista de entrada. */
export function vistasDeFlota(me: MeOnboarded): VistaFlota[] {
  return puedeVerBoosterFleet(me)
    ? ['combustible', 'documentos', 'mantenciones', 'mapa']
    : ['mapa', 'documentos'];
}

/**
 * `base` es la dirección desde la que se monta: `/app/flota`, o
 * `/app/booster-fleet` cuando es el Inicio de una empresa con Booster Fleet
 * solo. Las vistas enlazan a la misma base.
 */
export function PantallaFlota({
  me,
  base,
  cabecera,
  pie,
}: {
  me: MeOnboarded;
  base: '/app/flota' | '/app/booster-fleet';
  /** Va arriba del panel: «Tu primer viaje» del Inicio de Booster Fleet solo. */
  cabecera?: ReactNode;
  /** Va debajo del panel: la invitación del Inicio de Booster Fleet solo. */
  pie?: ReactNode;
}) {
  const empresa = me.active_membership?.empresa;
  const pedida = (useSearch({ strict: false }) as { vista?: VistaFlota }).vista;

  if (!empresa?.is_transportista) {
    return (
      <Layout me={me} title="Flota">
        <h1 className="font-bold text-2xl text-neutral-900 tracking-tight sm:text-3xl">Flota</h1>
        <output className="mt-6 block rounded-md border border-warning-500/30 bg-warning-50 p-4 text-sm text-warning-700">
          Tu empresa <strong>{empresa?.legal_name}</strong> no opera como transportista, así que no
          tiene flota en Booster.
        </output>
      </Layout>
    );
  }

  const vistas = vistasDeFlota(me);
  const primera = vistas[0] ?? 'mapa';
  const vista = pedida && vistas.includes(pedida) ? pedida : primera;

  const selector = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Vistas de Flota">
        <ul className="flex flex-wrap gap-2">
          {vistas.map((v) => {
            const activa = v === vista;
            return (
              <li key={v}>
                <Link
                  to={base}
                  search={v === primera ? {} : { vista: v }}
                  aria-current={activa ? 'page' : undefined}
                  data-testid={TESTID_VISTA[v]}
                  className={
                    activa
                      ? 'inline-flex items-center rounded-md border border-primary-600 bg-primary-50 px-3 py-2 font-medium text-primary-800 text-sm'
                      : 'inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-2 font-medium text-neutral-800 text-sm hover:bg-neutral-50'
                  }
                  style={{ minHeight: 'var(--touch-min)' }}
                >
                  {ETIQUETA_VISTA[v]}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <ul
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
        data-testid="flota-listas"
      >
        <li>
          <Link to="/app/vehiculos" className="font-medium text-primary-700 hover:underline">
            Ver camiones
          </Link>
        </li>
        <li>
          <Link to="/app/conductores" className="font-medium text-primary-700 hover:underline">
            Ver conductores
          </Link>
        </li>
      </ul>
    </div>
  );

  const contenido =
    vista === 'documentos' ? (
      <PanelCumplimiento puedeSubir={flagsDe(me).gestionarFlota} />
    ) : vista === 'mapa' ? (
      <MapaFlota />
    ) : null;

  if (puedeVerBoosterFleet(me)) {
    return (
      <Layout me={me} title="Flota">
        {cabecera}
        <PanelFlota
          vista={vista === 'combustible' || vista === 'mantenciones' ? vista : 'otra'}
          selector={selector}
        >
          {contenido}
        </PanelFlota>
        {pie}
      </Layout>
    );
  }
  return (
    <Layout me={me} title="Flota">
      <h1 className="font-bold text-2xl text-neutral-900 tracking-tight sm:text-3xl">Flota</h1>
      <div className="mt-4">{selector}</div>
      <div className="mt-6">{contenido}</div>
    </Layout>
  );
}

/**
 * Mapa en vivo de la flota con la lista de camiones: la vista «Mapa» de
 * `/app/flota`. Polling de 20 s; el doble clic en un camión abre su posición
 * en vivo.
 */
export function MapaFlota() {
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const scope = useEmpresaScope();
  const flotaQ = useQuery({
    queryKey: scope.key('flota'),
    queryFn: async () => {
      const res = await api.get<{ fleet: FleetVehicleResponse[] }>('/vehiculos/flota', scope.init);
      return res.fleet;
    },
    refetchInterval: 20_000,
  });

  const mapVehicles: FleetMapVehicle[] = (flotaQ.data ?? [])
    .filter((v) => v.position?.latitude != null && v.position?.longitude != null)
    .map((v) => ({
      id: v.id,
      plate: v.plate,
      latitude: v.position?.latitude ?? 0,
      longitude: v.position?.longitude ?? 0,
      speedKmh: v.position?.speed_kmh ?? null,
      hasTeltonika: Boolean(v.teltonika_imei),
    }));

  const totalCount = flotaQ.data?.length ?? 0;
  const reportingCount = mapVehicles.length;
  const noPosCount = totalCount - reportingCount;

  return (
    <section aria-labelledby="mapa-titulo" data-testid="flota-mapa">
      <div>
        <h2 id="mapa-titulo" className="font-semibold text-neutral-900 text-xl">
          Flota ahora
        </h2>
        <p className="mt-1 text-neutral-600 text-sm">
          Ubicación en tiempo real de todos los vehículos de tu empresa. Se actualiza cada 20
          segundos.
        </p>
      </div>

      {flotaQ.isLoading && <p className="mt-6 text-neutral-500">Cargando…</p>}
      {flotaQ.error && (
        <p className="mt-6 text-danger-700">
          Error al cargar la flota. Reintenta en unos segundos.
        </p>
      )}

      {flotaQ.data && flotaQ.data.length === 0 && (
        <div className="mt-6 rounded-md border border-neutral-200 border-dashed bg-white p-10 text-center">
          <Truck className="mx-auto h-10 w-10 text-neutral-400" aria-hidden />
          <p className="mt-3 font-medium text-neutral-900">Aún no tienes vehículos</p>
          <p className="mt-1 text-neutral-600 text-sm">
            Agrega vehículos a tu flota para empezar a verlos en este mapa.
          </p>
          <Link
            to="/app/vehiculos/nuevo"
            className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary-600 px-4 py-2 font-medium text-sm text-white hover:bg-primary-700"
          >
            Agregar vehículo
          </Link>
        </div>
      )}

      {flotaQ.data && flotaQ.data.length > 0 && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-neutral-600 text-sm">
            <span className="inline-flex items-center gap-1 rounded-md bg-success-50 px-2 py-1 font-medium text-success-700 text-xs">
              <Radio className="h-3.5 w-3.5" aria-hidden />
              {cuentaEstadoFlota('conectado', reportingCount)}
            </span>
            {noPosCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-1 font-medium text-neutral-600 text-xs">
                <MapPin className="h-3.5 w-3.5" aria-hidden />
                {cuentaEstadoFlota('sin_senal', noPosCount)}
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <FleetMap
                vehicles={mapVehicles}
                selectedId={selectedId}
                onSelectVehicle={(id) => setSelectedId(id)}
                height={520}
              />
            </div>

            <ul className="space-y-3 lg:max-h-[520px] lg:overflow-y-auto lg:pr-1">
              {flotaQ.data.map((v) => {
                const isSelected = selectedId === v.id;
                const hasPos = v.position?.latitude != null && v.position?.longitude != null;
                return (
                  <li key={v.id}>
                    <PressableArea
                      onClick={() => setSelectedId(v.id)}
                      onDoubleClick={() =>
                        void navigate({
                          to: '/app/vehiculos/$id/live',
                          params: { id: v.id },
                        })
                      }
                      className={`w-full rounded-lg border bg-white p-3 text-left shadow-sm transition ${
                        isSelected
                          ? 'border-primary-500 ring-2 ring-primary-200'
                          : 'border-neutral-200 hover:border-primary-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <ChileanPlate plate={v.plate} size="sm" />
                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 font-medium text-xs ${
                            v.status === 'activo'
                              ? 'bg-success-50 text-success-700'
                              : v.status === 'mantenimiento'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-neutral-100 text-neutral-600'
                          }`}
                        >
                          {v.status === 'activo'
                            ? 'Activo'
                            : v.status === 'mantenimiento'
                              ? 'Mantenimiento'
                              : 'Retirado'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 text-neutral-700 text-xs">
                        <div>
                          <div className="text-neutral-500 uppercase tracking-wider">Velocidad</div>
                          <div className="font-mono text-sm">
                            {v.position?.speed_kmh != null ? `${v.position.speed_kmh} km/h` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-neutral-500 uppercase tracking-wider">Reportado</div>
                          <div className="text-sm">
                            {hasPos ? (
                              <RelativeTime
                                date={v.position?.timestamp_device ?? null}
                                fallback={SIN_LECTURA}
                              />
                            ) : (
                              <span className="text-neutral-400">{SIN_LECTURA}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between">
                        <span className="text-neutral-400 text-xs">
                          {v.teltonika_imei ? 'Teltonika' : 'Sin device'}
                        </span>
                        <Link
                          to="/app/vehiculos/$id/live"
                          params={{ id: v.id }}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-primary-600 text-xs hover:underline"
                        >
                          <Navigation className="h-3.5 w-3.5" aria-hidden />
                          Ver en vivo
                        </Link>
                      </div>
                    </PressableArea>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
