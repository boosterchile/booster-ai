import { Button } from '@booster-ai/ui-components';
import { Link, Navigate } from '@tanstack/react-router';
import {
  CheckCircle2,
  MapPin,
  MessageCircle,
  Navigation,
  PackageCheck,
  RefreshCw,
  Settings,
  Truck,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { ChatPanel } from '../components/chat/ChatPanel.js';
import { AntesDeSalir } from '../components/conductor/AntesDeSalir.js';
import { AvisosDeUnToque } from '../components/conductor/AvisosDeUnToque.js';
import { DocumentosViajeConductor } from '../components/conductor/DocumentosViajeConductor.js';
import { ManejoDelViaje } from '../components/conductor/ManejoDelViaje.js';
import { MensajesCortosConductor } from '../components/conductor/MensajesCortosConductor.js';
import { ResultadoViaje } from '../components/conductor/ResultadoViaje.js';
import { VozConductor } from '../components/conductor/VozConductor.js';
import { WakeWordBanner } from '../components/conductor/WakeWordBanner.js';
import { saludoConductor } from '../components/conductor/saludo.js';
import { SugerenciaRutaCard } from '../components/eco-routing/SugerenciaRutaCard.js';
import { comunaDesdeDireccion } from '../components/inicio-transportista/modelo.js';
import { partesCuando } from '../components/inicio/cuando.js';
import { INICIO_LICENCIA_CONDUCTOR_ACTIVA } from '../components/inicio/flags.js';
import { IncidentePanel } from '../components/inicio/incidente-panel.js';
import { InstruccionesRetiroConductor } from '../components/instrucciones-retiro/InstruccionesRetiroConductor.js';
import { EcoRouteMapPreview } from '../components/offers/EcoRouteMapPreview.js';
import { BloqueFase } from '../components/viaje/BloqueFase.js';
import { DatosLibresViaje } from '../components/viaje/DatosLibresViaje.js';
import { useAssignmentEcoRoute } from '../hooks/use-assignment-eco-route.js';
import { useConfirmarRecogida } from '../hooks/use-confirmar-recogida.js';
import { useDriverPositionReporter } from '../hooks/use-driver-position-reporter.js';
import { useFeatureFlags } from '../hooks/use-feature-flags.js';
import { entregaActiva, useLlegadaDestino } from '../hooks/use-llegada-destino.js';
import type { MeResponse } from '../hooks/use-me.js';
import { usePreferenciasConductor } from '../hooks/use-preferencias-conductor.js';
import { ApiError, api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { respuestaDesdeUrl } from '../lib/eco-routing.js';
import { type EvidenciaEntrega, type FaseViaje, textoFase } from '../lib/fase-viaje.js';
import { logger } from '../lib/logger.js';
import { type LatLng, decodePolyline } from '../lib/polyline.js';
import { createCoachingVoice } from '../services/coaching-voice.js';
import {
  type PermissionStatus,
  queryDriverPermissions,
} from '../services/driver-mode-permissions.js';
import { leerPreferenciasConductor, perfilDeVoz } from '../services/preferencias-conductor.js';
import { isWakeWordEnabled } from '../services/wake-word-preference.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

/**
 * /app/conductor — Dashboard operacional del conductor.
 *
 * Es la **superficie principal** del conductor logueado. NO tiene
 * configuración de permisos ni preferencias aquí: eso vive en
 * /app/conductor/configuracion. Aquí el conductor ve solo lo que
 * importa cuando está por manejar:
 *
 *   1. **Saludo** — empresa y patente en chico, y el saludo según la fase
 *      del viaje (`.specs/frente9-conductor/` salida 3). El aviso de
 *      seguridad sigue presente, al pie y en tono de copiloto.
 *
 *   2. **Próximo servicio asignado** — el viaje que tienes que ejecutar
 *      ahora (origen → destino, carga, ventana de recogida, vehículo), con
 *      UNA acción principal según la fase: «Confirmar retiro» confirma la
 *      recogida y después sigue «Confirmar entrega». La posición no es un botón: si el vehículo no tiene
 *      Teltonika, el teléfono reporta solo desde la recogida hasta la
 *      entrega; si lo tiene, el camión reporta y la tarjeta lo dice.
 *
 *   3. **Acceso a configuración** — icono de engranaje en la esquina,
 *      lleva a /app/conductor/configuracion. Solo se entra ahí si
 *      necesitas cambiar permisos del navegador, la letra, el color o la voz.
 *
 * Si no hay servicios asignados aún, el estado vacío de la maqueta
 * `ConductorSinViajes`: "No tienes viajes asignados. Cuando tu empresa te
 * pase uno, aparece aquí y Booster te avisa."
 *
 * Diseño mobile-first: el conductor está en su celular, no en
 * escritorio. Cards grandes, tipografía clara, sin barras laterales.
 *
 * **Lenguaje**: "servicio" para referirse al viaje asignado (el
 * conductor no negocia ofertas — la transacción comercial es entre
 * la empresa de transporte y el generador de carga). Español neutro
 * latinoamericano: "tu/tienes/aquí" (no "vos/tenés/acá").
 */

/** Una parada de la hoja de ruta (ruta-parada-servicio §4.8). */
export interface ParadaDeHoja {
  orden: number;
  tipo: 'recogida' | 'entrega';
  resuelta_en: string | null;
  asignacion_id: string;
  cancelado: boolean;
  codigo_seguimiento: string;
  direccion: string;
  contacto: { nombre: string | null; telefono_e164: string | null } | null;
}

export interface HojaDeRutaConductor {
  id: string;
  estado: string;
  paradas: ParadaDeHoja[];
}

/** La parada que sigue: la primera sin resolver de una carga vigente. */
function paradaQueSigue(hoja: HojaDeRutaConductor): ParadaDeHoja | null {
  return hoja.paradas.find((p) => !p.resuelta_en && !p.cancelado) ?? null;
}

/** Una hoja solo aporta cuando la ruta lleva más de una carga. */
function esRutaCompartida(hoja: HojaDeRutaConductor): boolean {
  return new Set(hoja.paradas.map((p) => p.asignacion_id)).size > 1;
}

/**
 * Ordena las cargas como las pide la ruta: primero la de la parada que sigue.
 * Las que no están en una ruta compartida conservan su lugar, después.
 */
function ordenarPorRuta(
  assignments: DriverAssignment[],
  hojas: HojaDeRutaConductor[],
): DriverAssignment[] {
  const turno = new Map<string, number>();
  for (const hoja of hojas) {
    for (const p of hoja.paradas) {
      if (!p.resuelta_en && !p.cancelado && !turno.has(p.asignacion_id)) {
        turno.set(p.asignacion_id, p.orden);
      }
    }
  }
  const lugar = (a: DriverAssignment) => turno.get(a.id) ?? Number.MAX_SAFE_INTEGER;
  return assignments
    .map((a, i) => ({ a, i }))
    .sort((x, y) => lugar(x.a) - lugar(y.a) || x.i - y.i)
    .map(({ a }) => a);
}

export interface DriverAssignment {
  id: string;
  /** Ruta a la que pertenece la carga; ausente en respuestas anteriores a las rutas. */
  ruta_id?: string | null;
  status: string;
  /** Instante del retiro confirmado; ausente en respuestas anteriores. */
  picked_up_at?: string | null;
  trip: {
    id: string;
    tracking_code: string;
    status: string;
    origin: { address_raw: string; region_code: string | null };
    destination: { address_raw: string; region_code: string | null };
    cargo_type: string;
    cargo_weight_kg: number | null;
    pickup_window_start: string | null;
    pickup_window_end: string | null;
    /** editar-anular-cargas §12-P4 — datos libres que fija el generador. */
    consignee?: { name: string | null; phone_e164: string | null } | null;
    notes?: string | null;
    reference?: string | null;
    /** editar-anular-cargas §12-P7: el conductor solo sabe que existe, no qué propone. */
    cambio_pendiente?: { existe: true; creado_en: string | null } | null;
  };
  carrier_empresa: { id: string; legal_name: string | null };
  vehicle: { id: string; plate: string | null; has_teltonika: boolean } | null;
}

export function ConductorDashboardRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        // Gate por rol: la pantalla es del conductor. Un dueño o despachador
        // que llegue acá (link viejo, URL a mano) vuelve a su shell; el API
        // igual respondería vacío, pero no tiene por qué ver el panel.
        // CHEQUEOS_REEMPLAZADOS panel-conductor: antes role !== 'conductor'.
        if (!flagsDe(ctx.me).panelConductor) {
          return <Navigate to="/app" />;
        }
        return <ConductorDashboardPage me={ctx.me} />;
      }}
    </ProtectedRoute>
  );
}

/** Lo que la cabecera necesita saber del viaje destacado. */
interface ContextoViaje {
  /** Null = sin viaje asignado (o todavía cargando). */
  fase: FaseViaje | null;
  patente: string | null;
}

const SIN_VIAJE: ContextoViaje = { fase: null, patente: null };

/** Los dos avisos que la maqueta `ConductorEnCamino` deja a un toque. */
const AVISOS_EN_RUTA = ['demora', 'falla_mecanica'] as const;

function ConductorDashboardPage({ me }: { me: MeOnboarded }) {
  const [contexto, setContexto] = useState<ContextoViaje>(SIN_VIAJE);
  // Letra, color y contraste elegidos en «Tu Booster» (frente9-conductor salida 4).
  usePreferenciasConductor();
  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      {/* frente9-conductor salida 3: primero el saludo, enseguida el viaje. */}
      <ConductorHeader
        fullName={me.user.full_name}
        empresa={me.active_membership?.empresa?.legal_name ?? null}
        contexto={contexto}
      />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-4 sm:px-6 sm:py-6">
        <AssignmentsSection onContexto={setContexto} />
        <WakeWordActiveBanner />
        <PieSeguridad />
      </main>
    </div>
  );
}

/**
 * ADR-036 / T10-22 — "Oye Booster" con el flag global y la preferencia del
 * conductor encendidos. El banner refleja el estado real del micrófono
 * (`components/conductor/WakeWordBanner.tsx`).
 */
function WakeWordActiveBanner() {
  const { flags } = useFeatureFlags();
  const [enabled, setEnabled] = useState(() => isWakeWordEnabled());

  // Re-evaluar cada vez que el dashboard se monta (e.g. tras volver
  // desde /configuracion donde el conductor pudo haber tocado el toggle).
  useEffect(() => {
    setEnabled(isWakeWordEnabled());
  }, []);

  return <WakeWordBanner activo={flags.wake_word_voice_activated && enabled} />;
}

// ---------------------------------------------------------------------------
// Header del conductor — su propia identidad visual, sin Layout del carrier.
// ---------------------------------------------------------------------------

function ConductorHeader({
  fullName,
  empresa,
  contexto,
}: {
  fullName: string;
  empresa: string | null;
  contexto: ContextoViaje;
}) {
  // La hora se lee al montar y al cambiar la fase: el saludo no necesita un reloj.
  // biome-ignore lint/correctness/useExhaustiveDependencies: la fase es la que renueva la hora.
  const ahora = useMemo(() => new Date(), [contexto.fase]);
  const quien = [empresa, contexto.patente].filter(Boolean).join(' · ');
  return (
    <header className="border-neutral-200 border-b bg-white pt-safe">
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          {quien ? (
            <p data-testid="conductor-empresa" className="truncate text-neutral-600 text-xs">
              {quien}
            </p>
          ) : null}
          <h1
            data-testid="saludo-conductor"
            className="font-bold text-neutral-900 text-xl tracking-tight"
          >
            {saludoConductor(contexto.fase, fullName, ahora)}
          </h1>
        </div>
        <Link
          to="/app/conductor/configuracion"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 transition hover:bg-neutral-100"
          aria-label="Letra, color y voz"
          data-testid="link-configuracion-conductor"
        >
          <Settings className="h-5 w-5" aria-hidden />
        </Link>
      </div>
    </header>
  );
}

function ChipGps({ permiso }: { permiso: PermissionStatus }) {
  if (permiso !== 'granted') {
    return null;
  }
  return (
    <p
      data-testid="gps-activo"
      className="mt-4 inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-white px-3 py-1 text-neutral-800 text-sm"
    >
      <span className="h-2 w-2 rounded-full bg-success-500" aria-hidden />
      GPS activo
    </p>
  );
}

/**
 * Aviso de seguridad, al pie y en tono de copiloto (frente9-conductor salida 3).
 * `role="note"`, no `alert`: es permanente, no algo que acaba de pasar; con
 * `alert` el lector de pantalla lo anunciaba en cada montaje y enseñaba a
 * ignorar las alertas reales.
 */
function PieSeguridad() {
  return (
    <p role="note" data-testid="pie-seguridad" className="mt-6 text-neutral-600 text-sm">
      Con el camión en marcha, Booster te habla. El teléfono se queda quieto.
    </p>
  );
}

// ---------------------------------------------------------------------------
// Sección de servicios asignados (carga + GPS reporter inline).
// ---------------------------------------------------------------------------

function AssignmentsSection({
  onContexto,
}: {
  onContexto: (contexto: ContextoViaje) => void;
}) {
  const [assignments, setAssignments] = useState<DriverAssignment[]>([]);
  // La fase la conoce la tarjeta destacada (el retiro y la entrega se
  // confirman ahí); sube hasta la cabecera para el saludo.
  const [faseDestacada, setFaseDestacada] = useState<FaseViaje>('proximo');
  const [hojas, setHojas] = useState<HojaDeRutaConductor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [geoPermission, setGeoPermission] = useState<PermissionStatus>('unknown');
  const [refrescando, setRefrescando] = useState(false);
  // Sube con cada respuesta de `/me/assignments`: libera el bloqueo por un
  // 409 `cambio_pendiente` cuando la lista nueva ya no trae el cambio.
  const [versionCarga, setVersionCarga] = useState(0);

  // El fetch vive en un callback para poder repetirlo: el conductor recibe
  // servicios mientras tiene la pantalla abierta, y antes no había forma de
  // verlos sin saber recargar la app.
  const cargarServicios = useCallback(async () => {
    setError(null);
    setRefrescando(true);
    try {
      const res = await api.get<{
        assignments: DriverAssignment[];
        rutas?: HojaDeRutaConductor[];
      }>('/me/assignments');
      const compartidas = (res.rutas ?? []).filter(esRutaCompartida);
      setHojas(compartidas);
      setAssignments(ordenarPorRuta(res.assignments, compartidas));
      setVersionCarga((v) => v + 1);
    } catch (err) {
      // Mensajes en lenguaje del conductor: `Error 500: boom` no le sirve a
      // alguien que está en ruta.
      setError(
        err instanceof ApiError && err.status === 404
          ? 'No encontramos tu cuenta. Vuelve a iniciar sesión.'
          : 'No pudimos cargar tus servicios. Revisa tu señal e intenta nuevamente.',
      );
    } finally {
      // El PO tocó «Actualizar» y «no funcionó»: sí recargaba, pero sin
      // ninguna señal visible. Ahora el botón lo dice mientras carga.
      setRefrescando(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void cargarServicios().finally(() => {
      if (!cancelled) {
        setLoading(false);
      }
    });

    queryDriverPermissions()
      .then((p) => {
        if (!cancelled) {
          setGeoPermission(p.geo);
        }
      })
      .catch(() => {
        // No tragar el fallo: sin esto el botón de GPS quedaba deshabilitado
        // para siempre y el conductor no sabía por qué.
        if (!cancelled) {
          setGeoPermission('unknown');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cargarServicios]);

  const destacado = assignments[0] ?? null;
  const patenteDestacada = destacado?.vehicle?.plate ?? null;
  const hayViaje = destacado !== null;
  useEffect(() => {
    onContexto(hayViaje ? { fase: faseDestacada, patente: patenteDestacada } : SIN_VIAJE);
  }, [onContexto, hayViaje, faseDestacada, patenteDestacada]);

  if (loading) {
    return (
      <section>
        <div className="rounded-lg border border-neutral-200 bg-white p-6 text-center text-neutral-500 text-sm">
          Cargando tus servicios…
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="space-y-3">
        {/* Este SÍ es un alert: acaba de pasar algo que el conductor tiene que
            saber ahora. */}
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-lg border border-danger-200 bg-danger-50 p-4 text-danger-700 text-sm"
        >
          {error}
        </div>
        <Button
          variant="secondary"
          onClick={() => void cargarServicios()}
          className="w-full text-base"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Reintentar
        </Button>
      </section>
    );
  }

  if (assignments.length === 0) {
    return (
      <section>
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center">
          <Truck className="mx-auto h-12 w-12 text-neutral-300" aria-hidden />
          {/* Maqueta `ConductorSinViajes` (`.specs/frente4-alta-primer-viaje` §5). */}
          <h2 className="mt-3 font-semibold text-base text-neutral-900">Camino despejado.</h2>
          <p className="mt-2 text-neutral-600 text-sm">
            No tienes viajes asignados. Cuando tu empresa te pase uno, aparece aquí y Booster te
            avisa.
          </p>
        </div>
        {/* El conductor recibe servicios con la pantalla abierta: sin esto
            tendría que saber recargar la app para verlos. */}
        <Button
          variant="secondary"
          onClick={() => void cargarServicios()}
          disabled={refrescando}
          className="mt-4 w-full text-base"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          {refrescando ? 'Actualizando…' : 'Actualizar'}
        </Button>
        {/* frente9-conductor salida 7: qué dejar listo mientras no hay viaje. */}
        <AntesDeSalir ubicacion={geoPermission} />
      </section>
    );
  }

  const [primero, ...resto] = assignments;
  if (!primero) {
    return null;
  }

  return (
    <section className="space-y-4">
      {hojas.map((hoja) => (
        <HojaDeRuta key={hoja.id} hoja={hoja} />
      ))}
      <AssignmentCard
        destacado
        assignment={primero}
        geoPermission={geoPermission}
        versionCarga={versionCarga}
        onFase={setFaseDestacada}
      />
      {resto.length > 0 ? (
        <div>
          <h2 className="font-semibold text-neutral-500 text-xs uppercase tracking-wider">
            Después
          </h2>
          <ul className="mt-2 space-y-2">
            {resto.map((item) => (
              <li key={item.id}>
                <AssignmentCard
                  assignment={item}
                  geoPermission={geoPermission}
                  versionCarga={versionCarga}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : faseDestacada === 'entregado' ? (
        // frente9-conductor salida 8: entregó y no le queda otro viaje.
        <p data-testid="cierre-del-dia" className="text-center text-base text-neutral-700">
          Por hoy, eso es todo.
        </p>
      ) : null}
      <Button
        variant="secondary"
        onClick={() => void cargarServicios()}
        disabled={refrescando}
        className="w-full text-base"
      >
        <RefreshCw className="h-4 w-4" aria-hidden />
        {refrescando ? 'Actualizando…' : 'Actualizar'}
      </Button>
      <ChipGps permiso={geoPermission} />
      {INICIO_LICENCIA_CONDUCTOR_ACTIVA ? (
        <p data-testid="licencia-conductor" className="mt-2 text-neutral-600 text-sm">
          Licencia por vencer
        </p>
      ) : null}
    </section>
  );
}

/**
 * Hoja de ruta: las paradas de una ruta con varias cargas, en el orden en que
 * la oficina la armó (el conductor no reordena, spec §11-3). Dice cuál sigue;
 * cada parada se confirma en la tarjeta de su carga, más abajo.
 */
function HojaDeRuta({ hoja }: { hoja: HojaDeRutaConductor }) {
  const vigentes = hoja.paradas.filter((p) => !p.cancelado);
  const hechas = vigentes.filter((p) => p.resuelta_en).length;
  const sigue = paradaQueSigue(hoja);
  return (
    <section
      aria-label="Hoja de ruta"
      className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold text-base text-neutral-900">Hoja de ruta</h2>
        <p className="text-neutral-600 text-sm">
          {vigentes.length} paradas · {hechas} {hechas === 1 ? 'hecha' : 'hechas'}
        </p>
      </div>
      <ol className="mt-3 space-y-2">
        {hoja.paradas.map((p, i) => {
          const esLaQueSigue = p === sigue;
          const estado = p.cancelado
            ? 'Cancelada'
            : p.resuelta_en
              ? 'Hecha'
              : esLaQueSigue
                ? 'Sigue'
                : null;
          return (
            <li
              key={`${p.asignacion_id}-${p.tipo}`}
              aria-current={esLaQueSigue ? 'step' : undefined}
              className={`flex items-start gap-3 rounded-md border px-3 py-2 ${
                esLaQueSigue
                  ? 'border-primary-300 bg-primary-50'
                  : 'border-neutral-200 bg-neutral-50'
              }`}
            >
              <span
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-semibold text-xs ${
                  esLaQueSigue ? 'bg-primary-600 text-white' : 'bg-neutral-200 text-neutral-700'
                }`}
              >
                {i + 1}
              </span>
              <div
                className={`min-w-0 flex-1 text-sm ${
                  p.cancelado ? 'text-neutral-400 line-through' : 'text-neutral-800'
                }`}
              >
                <p className="font-medium">
                  {p.tipo === 'recogida' ? 'Recoger' : 'Entregar'}{' '}
                  <span className="font-mono text-neutral-600 text-xs">{p.codigo_seguimiento}</span>
                </p>
                <p className="break-words">{p.direccion}</p>
                {p.contacto?.nombre ? (
                  <p className="text-neutral-600 text-xs">{p.contacto.nombre}</p>
                ) : null}
              </div>
              {estado ? (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 font-medium text-xs ${
                    estado === 'Sigue'
                      ? 'bg-primary-600 text-white'
                      : estado === 'Hecha'
                        ? 'bg-success-50 text-success-700'
                        : 'bg-neutral-200 text-neutral-600'
                  }`}
                >
                  {estado}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Traduce el fallo de `PATCH /assignments/:id/confirmar-entrega` a algo que un
 * conductor pueda accionar desde la ruta.
 *
 * Verificado contra el API real (e2e 2026-08-02): con
 * `REQUIRE_DOCUMENT_TO_CLOSE=true` —el default de `config.ts`— el cierre
 * responde 409 `documento_requerido` mientras el viaje no tenga guía o factura
 * subida, y 200 apenas existe una. El conductor **no puede** subirla:
 * `requireWriteRole` en transport-documents exige `dueno|admin|despachador`.
 * Un mensaje genérico lo deja golpeando el botón sin saber que el bloqueo no
 * es suyo ni de su señal.
 */
function mensajeDeCierre(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'documento_requerido':
        return 'Falta la guía de despacho o factura de este viaje. Pídela en tu oficina: desde esta pantalla no se puede subir.';
      case 'ted_no_decodificado':
        return 'El documento del viaje se está procesando. Intenta de nuevo en unos minutos.';
      case 'invalid_status':
        return 'Este viaje ya está entregado o cerrado. No hay nada más que confirmar.';
      case 'not_assigned_driver':
        return 'Solo el conductor asignado puede confirmar esta entrega.';
      case 'forbidden_owner_mismatch':
      case 'no_active_empresa':
        return 'Tu cuenta no tiene permiso para cerrar este viaje. Avísale a tu empresa.';
      case 'assignment_not_found':
      case 'trip_not_found':
        return 'No encontramos este viaje. Actualiza la lista.';
      default:
        // El backend contestó: culpar a la señal sería mentira.
        return 'No pudimos confirmar la entrega. Avísale a tu empresa.';
    }
  }
  return 'No pudimos confirmar la entrega. Revisa tu señal e intenta de nuevo.';
}

// ---------------------------------------------------------------------------
// Card de un servicio asignado: una acción principal por fase, posición
// automática. Antes mostraba cuatro botones a la vez (GPS, navegar, recogida,
// entrega) y el conductor no sabía cuál tocar (reporte del PO, 2026-09-14).
// ---------------------------------------------------------------------------

type FaseServicio = 'por_recoger' | 'en_ruta' | 'entregada';

/**
 * Enlace secundario a Google Maps. Con coordenadas va a las coordenadas:
 * el texto de una dirección como «Ruta 5 Norte km 470, La Serena» Google
 * Maps NO lo encuentra y abre un mapa vacío (reporte del PO, 2026-09-14),
 * mientras que la ruta eco de la asignación (Routes API) ya resolvió ambos
 * extremos. No es el camino principal: abrir Maps deja el documento oculto
 * y el browser corta `watchPosition` (BOO-83ND2C).
 */
function mapsHref(address: string, coords: LatLng | null): string {
  const destination = coords ? `${coords.lat},${coords.lng}` : address;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving&dir_action=navigate`;
}

/**
 * Ruta dentro de la tarjeta. El botón principal no sale de Conductor, así
 * el teléfono sigue siendo el reportero. Maps queda en un enlace aparte y,
 * cuando el teléfono es la fuente, el texto dice que eso pausa el GPS.
 */
function NavegacionEnPantalla({
  etiqueta,
  testId,
  mapsTestId,
  address,
  coords,
  polylineEncoded,
  cargandoRuta,
  pausaGps,
  abrirSignal = 0,
  posicion = null,
}: {
  etiqueta: string;
  testId: string;
  mapsTestId: string;
  address: string;
  coords: LatLng | null;
  polylineEncoded: string | null;
  cargandoRuta: boolean;
  pausaGps: boolean;
  abrirSignal?: number;
  /** mapa-unico-viaje: posición real del camión; la ruta se dibuja desde ahí. */
  posicion?: LatLng | null;
}) {
  const [abierta, setAbierta] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const vista = useRef(0);

  useEffect(() => {
    if (abrirSignal > vista.current) {
      vista.current = abrirSignal;
      setAbierta(true);
    }
  }, [abrirSignal]);

  useEffect(() => {
    if (!abierta) {
      return;
    }
    const el = panelRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [abierta]);

  return (
    <div className="space-y-2">
      <Button
        variant="secondary"
        data-testid={testId}
        className="w-full text-base"
        aria-expanded={abierta}
        onClick={() => setAbierta((v) => !v)}
      >
        <MapPin className="h-4 w-4" aria-hidden />
        {etiqueta}
      </Button>
      {abierta && (
        <section
          ref={panelRef}
          data-testid="ruta-en-app"
          aria-label="Ruta en esta pantalla"
          className="space-y-2 rounded-md border border-neutral-200 bg-white p-2"
        >
          <p className="font-medium text-neutral-900 text-sm">{address}</p>
          {polylineEncoded ? (
            <EcoRouteMapPreview
              polylineEncoded={polylineEncoded}
              height={260}
              posicion={posicion}
            />
          ) : cargandoRuta ? (
            <p className="text-neutral-700 text-sm" data-testid="ruta-en-app-cargando">
              Cargando la ruta…
            </p>
          ) : (
            <p className="text-neutral-700 text-sm" data-testid="ruta-en-app-sin-dibujo">
              Todavía no hay un dibujo de la ruta.
            </p>
          )}
          <p className="text-neutral-600 text-sm">
            {pausaGps
              ? 'La ruta queda en esta pantalla y el teléfono sigue enviando la posición.'
              : 'La ruta queda en esta pantalla.'}
          </p>
        </section>
      )}
      <a
        href={mapsHref(address, coords)}
        target="_blank"
        rel="noreferrer"
        data-testid={mapsTestId}
        className="block w-full py-1 text-center text-neutral-500 text-sm underline-offset-2 hover:underline"
      >
        {pausaGps ? 'Abrir en Maps (pausa el reporte GPS)' : 'Abrir en Maps'}
      </a>
    </div>
  );
}

/**
 * Franja de confirmación en la propia tarjeta, en vez del diálogo del
 * navegador: en la PWA de iOS ese diálogo aparece como alerta del sistema,
 * sin el estilo de la app, y la respuesta no siempre devuelve el foco a la
 * página. Dos botones grandes, para operarla con el celular en la mano.
 */
function ConfirmacionInline({
  pregunta,
  onConfirmar,
  onCancelar,
  children,
}: {
  pregunta: string;
  onConfirmar: () => void;
  onCancelar: () => void;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label="Confirmación"
      data-testid="confirmacion-inline"
      className="space-y-3 rounded-md border border-primary-300 bg-primary-50 p-3"
    >
      <p className="font-medium text-neutral-900 text-sm">{pregunta}</p>
      {children ? <div>{children}</div> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" onClick={onConfirmar} className="text-base">
          Sí, confirmar
        </Button>
        <Button variant="secondary" onClick={onCancelar} className="text-base">
          No
        </Button>
      </div>
    </section>
  );
}

/**
 * Chat in-app del viaje (sistema de registro). Overlay mobile-first: el
 * conductor coordina con el generador desde su pantalla, no desde la de
 * la oficina. Tras entregar, el mismo overlay queda read-only.
 */
function ConductorChat({
  assignmentId,
  readOnly,
}: {
  assignmentId: string;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setOpen(true)}
        data-testid="abrir-chat-viaje"
        aria-label="Abrir chat con el generador de carga"
        className="w-full text-base"
      >
        <MessageCircle className="h-4 w-4" aria-hidden />
        Chat con el generador
      </Button>
      {open ? (
        <div
          className="fixed inset-0 z-40 flex flex-col bg-white pt-safe"
          data-testid="chat-viaje-overlay"
        >
          <ChatPanel
            assignmentId={assignmentId}
            title="Chat con el generador de carga"
            readOnly={readOnly}
            onClose={() => setOpen(false)}
          />
        </div>
      ) : null}
    </>
  );
}

export function AssignmentCard({
  assignment,
  geoPermission,
  sugerenciasRuta = true,
  instruccionesRetiro = true,
  comprobarLlegada = true,
  mensajesCortos = true,
  voz = true,
  destacado = false,
  versionCarga,
  onFase,
}: {
  assignment: DriverAssignment;
  geoPermission: PermissionStatus;
  /** Contador de cargas de `/me/assignments` (ver `useConfirmarRecogida`). */
  versionCarga?: number;
  /** T10-23: false en la preview pública (`/apariencia-conductor`), que no tiene sesión ni viaje real. */
  sugerenciasRuta?: boolean;
  /** viaje-por-fases §3.3: false en la preview pública; sin sesión no hay llegada que consultar. */
  comprobarLlegada?: boolean;
  /** mensajes-cortos-conductor: false en la preview pública, que no tiene sesión. */
  mensajesCortos?: boolean;
  /** instrucciones-retiro: false en la preview pública, que no tiene sesión ni viaje real. */
  instruccionesRetiro?: boolean;
  /** frente9-conductor: false en la preview pública, que no tiene viaje que confirmar. */
  voz?: boolean;
  destacado?: boolean;
  /** Avisa la fase del viaje cada vez que cambia (la cabecera saluda según ella). */
  onFase?: (fase: FaseViaje) => void;
}) {
  const reporter = useDriverPositionReporter();
  const a = assignment;
  // Con Teltonika la huella se mide con el equipo del camión (T10): el
  // teléfono no tiene que reportar nada y la tarjeta no lo pide.
  const hasTeltonika = a.vehicle?.has_teltonika === true;
  const [entregando, setEntregando] = useState(false);
  const [entregada, setEntregada] = useState(false);
  const [entregaError, setEntregaError] = useState<string | null>(null);
  const [soloConductorAsignado, setSoloConductorAsignado] = useState(false);
  // Acción pendiente de confirmar. Recogida y entrega son irreversibles en
  // la operación: se confirman antes, para que no las dispare un toque
  // accidental con el celular en el bolsillo. La confirmación es una franja
  // dentro de la tarjeta, no un diálogo del navegador: en la PWA de iOS ese
  // diálogo sale como alerta del sistema, sin estilo y sin devolver el foco.
  const [confirmando, setConfirmando] = useState<'recogida' | 'entrega' | 'entrega_lejos' | null>(
    null,
  );
  // viaje-por-fases §3.1: quién recibe (opcional), propuesto desde el
  // destinatario que fijó el generador.
  const [receptor, setReceptor] = useState(a.trip.consignee?.name ?? '');
  // foto-entrega: opcional. Si la subida falla, la entrega se confirma igual.
  const [foto, setFoto] = useState<File | null>(null);
  const [fotoNoSubida, setFotoNoSubida] = useState(false);
  const [retiradoEn, setRetiradoEn] = useState<string | null>(a.picked_up_at ?? null);
  const [entregadoEn, setEntregadoEn] = useState<string | null>(null);
  const [evidencia, setEvidencia] = useState<EvidenciaEntrega | null>(null);
  const [senalRuta, setSenalRuta] = useState(0);
  const [documentosAbiertos, setDocumentosAbiertos] = useState(false);
  const [incidenteAbierto, setIncidenteAbierto] = useState(false);

  // Recogida híbrida (T9, medicion-huella-segmento): el geofence del origen
  // —que el API evalúa con cada posición reportada— SUGIERE; el conductor
  // confirma con un tap y viaja el instante del cruce. Sin geofence, el tap
  // manual sigue igual (el servidor pone la hora).
  const recogida = useConfirmarRecogida({
    assignmentId: a.id,
    initialRecogida: a.status === 'recogido',
    geofence: reporter.lastGeofence,
    cambioPendiente: a.trip.cambio_pendiente?.existe === true,
    ...(versionCarga !== undefined ? { versionCarga } : {}),
  });

  const fase: FaseServicio = entregada
    ? 'entregada'
    : recogida.recogida
      ? 'en_ruta'
      : 'por_recoger';
  const faseViaje: FaseViaje =
    fase === 'entregada' ? 'entregado' : fase === 'en_ruta' ? 'en_camino' : 'proximo';
  const avisarFase = useRef(onFase);
  avisarFase.current = onFase;
  useEffect(() => {
    avisarFase.current?.(faseViaje);
  }, [faseViaje]);
  // «Repetir» se dice en voz alta; sin síntesis en el navegador queda el texto.
  const vozAlta = useMemo(
    () => createCoachingVoice(perfilDeVoz(leerPreferenciasConductor().voz)),
    [],
  );

  // La hora del retiro para el bloque «En camino»: la del API si ya venía
  // retirado; si se confirma en esta pantalla, el momento en que cambió la fase.
  useEffect(() => {
    if (recogida.recogida) {
      setRetiradoEn((previo) => previo ?? new Date().toISOString());
    }
  }, [recogida.recogida]);

  // viaje-por-fases §3.3: la entrega se activa al llegar con el camión detenido.
  const consultaLlegada = useLlegadaDestino(
    a.id,
    comprobarLlegada && fase === 'en_ruta',
    hasTeltonika ? null : reporter.lastPosition,
  );
  const llegada = comprobarLlegada
    ? entregaActiva(consultaLlegada)
    : { activa: true, comprobando: false };

  // Extremos de la ruta eco = coordenadas reales de origen y destino para los
  // enlaces de navegación (ver mapsHref). Sin ruta, cae al texto.
  const ecoRoute = useAssignmentEcoRoute(a.id, { enabled: fase !== 'entregada' });
  // Acción de la notificación de sugerencia de ruta (`?sugerencia=&respuesta=`),
  // leída una sola vez al montar: el SW no tiene sesión para llamar al api.
  const [respuestaNotificacion] = useState(() =>
    typeof window === 'undefined' ? null : respuestaDesdeUrl(window.location.search),
  );
  const polylineEncoded = ecoRoute.data?.polyline_encoded ?? null;
  // mapa-unico-viaje §3: el único mapa parte de la última posición del
  // teléfono. Con Teltonika el teléfono no la conoce y parte del origen.
  const ultimaLat = hasTeltonika ? null : (reporter.lastPosition?.latitude ?? null);
  const ultimaLng = hasTeltonika ? null : (reporter.lastPosition?.longitude ?? null);
  const posicionCamion = useMemo<LatLng | null>(
    () => (ultimaLat !== null && ultimaLng !== null ? { lat: ultimaLat, lng: ultimaLng } : null),
    [ultimaLat, ultimaLng],
  );
  const extremos = useMemo<{ origen: LatLng; destino: LatLng } | null>(() => {
    if (!polylineEncoded) {
      return null;
    }
    const puntos = decodePolyline(polylineEncoded);
    const origen = puntos[0];
    const destino = puntos[puntos.length - 1];
    return puntos.length >= 2 && origen && destino ? { origen, destino } : null;
  }, [polylineEncoded]);

  // Posición automática (vehículo sin Teltonika). En ruta arranca siempre: es
  // el momento en que iOS pide la ubicación, no antes. Antes de recoger solo
  // si el permiso ya está concedido (sin prompt), para que el geofence del
  // origen pueda sugerir la recogida. Un intento por fase: si el permiso se
  // niega, no se insiste en cada render; queda el botón «Reintentar».
  const { isWatching, start: iniciarReporte } = reporter;
  const intentoAutoInicio = useRef<FaseServicio | null>(null);
  useEffect(() => {
    if (hasTeltonika || isWatching || fase === 'entregada') {
      return;
    }
    if (fase === 'por_recoger' && geoPermission !== 'granted') {
      return;
    }
    if (intentoAutoInicio.current === fase) {
      return;
    }
    intentoAutoInicio.current = fase;
    iniciarReporte(a.id);
  }, [a.id, fase, geoPermission, hasTeltonika, isWatching, iniciarReporte]);

  async function ejecutarConfirmacion() {
    const accion = confirmando;
    setConfirmando(null);
    if (accion === 'recogida') {
      await recogida.confirmar();
    } else if (accion === 'entrega' || accion === 'entrega_lejos') {
      await entregar();
    }
  }

  async function entregar() {
    setEntregaError(null);
    setSoloConductorAsignado(false);
    setEntregando(true);
    try {
      if (!hasTeltonika) {
        // Lo que quedó en cola sin señal cuenta para la cobertura solo si
        // entra ANTES de cerrar: tras la entrega el API lo rechaza (409).
        // flush() está acotado (8 s): si no alcanza, se confirma igual.
        await reporter.flush();
      }
      // La foto va antes de confirmar: con el viaje abierto el api la acepta
      // sin plazo. Un fallo no detiene la entrega; queda avisado.
      setFotoNoSubida(false);
      if (foto) {
        try {
          const form = new FormData();
          form.set('file', foto);
          await api.postForm(`/assignments/${a.id}/evidencia-entrega/foto`, form);
        } catch (err) {
          logger.warn({ err, assignmentId: a.id }, 'no se pudo subir la foto de la entrega');
          setFotoNoSubida(true);
        }
      }
      // La posición del teléfono va como respaldo de la que el servidor ya
      // tiene; con ella decide si la entrega tiene evidencia de posición.
      const ultima = hasTeltonika ? null : reporter.lastPosition;
      const nombre = receptor.trim();
      const respuesta = await api.patch<{ delivered_at?: string }>(
        `/assignments/${a.id}/confirmar-entrega`,
        {
          ...(ultima
            ? {
                posicion: {
                  latitude: ultima.latitude,
                  longitude: ultima.longitude,
                  timestamp_device: ultima.timestamp,
                },
              }
            : {}),
          ...(nombre ? { receptor_nombre: nombre } : {}),
        },
      );
      setEntregadoEn(respuesta?.delivered_at ?? new Date().toISOString());
      setEntregada(true);
      if (!hasTeltonika) {
        // La ventana de medición cierra con la entrega: el teléfono deja de
        // reportar solo, sin que el conductor tenga que acordarse.
        reporter.stop();
      }
    } catch (err) {
      setEntregaError(mensajeDeCierre(err));
      setSoloConductorAsignado(err instanceof ApiError && err.code === 'not_assigned_driver');
    } finally {
      setEntregando(false);
    }
  }

  return (
    <article
      className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm"
      data-testid={`assignment-card-${a.id}`}
    >
      {destacado ? (
        <HeroViaje
          assignment={a}
          fase={faseViaje}
          retiradoEn={retiradoEn}
          entregadoEn={entregadoEn}
          evidencia={evidencia}
        >
          {fase === 'entregada' ? (
            // Al entregar, el resultado ocupa el lugar del viaje.
            <div className="space-y-2 text-neutral-900">
              <output className="block rounded-md border border-success-200 bg-success-50 p-2 text-sm text-success-800">
                Entrega confirmada. ¡Gracias!
              </output>
              {fotoNoSubida ? (
                <output
                  data-testid="foto-no-subida"
                  className="block rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900 text-sm"
                >
                  La entrega quedó confirmada, pero no pudimos guardar la foto.
                </output>
              ) : null}
              <ResultadoViaje
                assignmentId={a.id}
                onResultado={(r) => setEvidencia(r.assignment.evidencia_entrega ?? null)}
              />
              <ManejoDelViaje assignmentId={a.id} />
            </div>
          ) : null}
        </HeroViaje>
      ) : null}
      {/* mensajes-cortos-conductor §5: lo que avisan quien envía y quien recibe. */}
      {mensajesCortos && fase !== 'entregada' ? (
        <div className="mb-4 empty:hidden">
          <MensajesCortosConductor assignmentId={a.id} />
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <div className="font-mono text-neutral-600 text-sm">{a.trip.tracking_code}</div>
        {a.vehicle?.plate && (
          <div className="rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700 text-xs">
            <Truck className="mr-1 inline h-3 w-3" aria-hidden />
            {a.vehicle.plate}
          </div>
        )}
      </div>

      <div className="mt-3 space-y-2 text-sm">
        <div className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-success-700" aria-hidden />
          <div>
            <div className="text-neutral-500 text-sm">Origen</div>
            <div className="text-neutral-900">{a.trip.origin.address_raw}</div>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-danger-700" aria-hidden />
          <div>
            <div className="text-neutral-500 text-sm">Destino</div>
            <div className="text-neutral-900">{a.trip.destination.address_raw}</div>
          </div>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="text-neutral-500">Tipo de carga</dt>
          <dd className="font-medium text-neutral-900">{a.trip.cargo_type.replace('_', ' ')}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Peso</dt>
          <dd className="font-medium text-neutral-900">
            {a.trip.cargo_weight_kg
              ? `${a.trip.cargo_weight_kg.toLocaleString('es-CL')} kg`
              : 'No declarado'}
          </dd>
        </div>
        {a.trip.pickup_window_start && (
          <div className="col-span-2">
            <dt className="text-neutral-500">Ventana de recogida</dt>
            <dd className="font-medium text-neutral-900">
              {formatPickupWindow(a.trip.pickup_window_start, a.trip.pickup_window_end)}
            </dd>
          </div>
        )}
      </dl>

      {/* Posición: nunca un botón para iniciar. */}
      <div className="mt-4 border-neutral-200 border-t pt-4">
        <div className="flex items-center gap-2 text-neutral-700 text-xs uppercase tracking-wide">
          <Navigation className="h-3 w-3" aria-hidden />
          Posición
        </div>
        {hasTeltonika ? (
          <output data-testid="posicion-camion" className="mt-2 block text-neutral-700 text-sm">
            Tu camión reporta la posición solo. No tienes que hacer nada.
          </output>
        ) : reporter.isWatching ? (
          reporter.enSegundoPlano || reporter.avisoPausa ? (
            <output
              data-testid="posicion-degradada"
              className="mt-2 block rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 text-sm"
            >
              {reporter.enSegundoPlano
                ? `El reporte está pausado: esta pantalla no está al frente. El seguimiento muestra la última posición que alcanzó a salir · ${reporter.pointsSent} puntos enviados`
                : `El reporte se pausó al salir de esta pantalla. Ya volvió a enviar · ${reporter.pointsSent} puntos enviados`}
              {reporter.queued > 0 ? ` · ${reporter.queued} pendientes de envío` : ''}
            </output>
          ) : (
            <output
              data-testid="posicion-en-vivo"
              className="mt-2 block rounded-md bg-success-50 px-3 py-2 text-sm text-success-700"
            >
              {`Reportando mientras esta pantalla está al frente · ${reporter.pointsSent} puntos enviados`}
              {reporter.queued > 0 ? ` · ${reporter.queued} pendientes de envío` : ''}
            </output>
          )
        ) : fase === 'por_recoger' ? (
          <p className="mt-2 text-neutral-600 text-sm">
            Al confirmar la recogida, tu teléfono empezará a reportar la posición. Si te lo pide,
            permite la ubicación.
          </p>
        ) : fase === 'en_ruta' ? (
          <div className="mt-2 space-y-2">
            <div
              role="alert"
              className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900 text-sm"
            >
              No estamos recibiendo tu posición. Permite la ubicación para app.boosterchile.com y
              vuelve a intentar.
            </div>
            <Button
              variant="secondary"
              onClick={() => reporter.start(a.id)}
              data-testid="gps-retry"
              className="w-full text-base"
            >
              <Navigation className="h-4 w-4" aria-hidden />
              Reintentar ubicación
            </Button>
          </div>
        ) : null}
        {!hasTeltonika && fase !== 'entregada' && (
          <p data-testid="aviso-maps-pausa" className="mt-2 text-neutral-600 text-sm">
            Si abres Maps, el teléfono deja de enviar la posición hasta que vuelvas a esta pantalla.
            El seguimiento muestra la última que alcanzó a salir.
          </p>
        )}
        {!hasTeltonika && reporter.lastError && (
          <div className="mt-2 rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-xs">
            {reporter.lastError}
          </div>
        )}
      </div>

      {/* Acciones del conductor, en SU pantalla: UNA principal por fase.
          Antes acá había un link a `/app/asignaciones/$id`, que es superficie
          del TRANSPORTISTA: el conductor pasa su gate (su empresa es
          transportista) y terminaba viendo herramientas de su jefe — "asignar
          conductor" y el factoring de Cobra hoy—, cuyas acciones después le
          respondían 403. */}
      {/* editar-anular-cargas §12-P4: contacto del destinatario, notas y referencia,
          antes y durante el viaje (al entregar es cuando más sirve el contacto). */}
      <DatosLibresViaje
        className="mt-4"
        consignee={a.trip.consignee ?? null}
        notes={a.trip.notes ?? null}
        reference={a.trip.reference ?? null}
      />
      <div className="mt-4 space-y-2 border-neutral-100 border-t pt-4">
        {fase === 'por_recoger' && (
          <>
            {instruccionesRetiro && <InstruccionesRetiroConductor tripId={a.trip.id} />}
            {recogida.bloqueadaPorCambio && (
              <output
                data-testid="cambio-pendiente-conductor"
                className="block rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 text-sm"
              >
                Hay un cambio pendiente. Espera la respuesta de tu transportista antes de recoger.
              </output>
            )}
            {recogida.sugerida && !recogida.bloqueadaPorCambio && (
              // El geofence solo sugiere: <output> anuncia la llegada al punto
              // de recogida sin disparar nada. El tap sigue siendo del conductor.
              <output
                data-testid="sugerencia-recogida"
                className="block rounded-md border border-primary-200 bg-primary-50 p-2 text-primary-800 text-sm"
              >
                Estás en el punto de recogida. Cuando la carga esté arriba del camión, confírmala.
              </output>
            )}
            {/* Confirmarla mueve el viaje a `en_proceso`, que es lo que destraba la
                posición en el link de tracking del destinatario y lo que hace que
                su empresa deje de ver «Por recoger» en Servicios. */}
            {confirmando === 'recogida' && !recogida.bloqueadaPorCambio ? (
              <ConfirmacionInline
                pregunta="¿Confirmas que ya cargaste esta carga en el camión?"
                onConfirmar={() => void ejecutarConfirmacion()}
                onCancelar={() => setConfirmando(null)}
              />
            ) : (
              <Button
                variant="primary"
                onClick={() => setConfirmando('recogida')}
                disabled={recogida.recogiendo || recogida.bloqueadaPorCambio}
                data-testid="confirmar-recogida"
                className="w-full text-base"
              >
                <PackageCheck className="h-4 w-4" aria-hidden />
                {recogida.recogiendo ? 'Registrando…' : 'Confirmar retiro'}
              </Button>
            )}
            {destacado ? (
              <AccionesViaje
                onRuta={() => setSenalRuta((valor) => valor + 1)}
                documentosAbiertos={documentosAbiertos}
                onDocumentos={() => setDocumentosAbiertos((valor) => !valor)}
                incidenteAbierto={incidenteAbierto}
                onIncidente={() => setIncidenteAbierto((valor) => !valor)}
                assignmentId={a.id}
                tripId={a.trip.id}
              />
            ) : null}
            <NavegacionEnPantalla
              etiqueta="Ir al origen"
              testId="navegar-origen"
              mapsTestId="abrir-maps-origen"
              address={a.trip.origin.address_raw}
              coords={extremos?.origen ?? null}
              polylineEncoded={polylineEncoded}
              cargandoRuta={ecoRoute.isPending === true && polylineEncoded == null}
              pausaGps={!hasTeltonika}
              abrirSignal={senalRuta}
              posicion={posicionCamion}
            />
            {recogida.error && (
              <div
                role="alert"
                aria-live="assertive"
                className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
              >
                {recogida.error}
              </div>
            )}
            {/* La entrega NO exige recogida previa: la tabla de transiciones
                permite `asignado → entregado` y bloquearla castigaría al conductor
                que olvidó apretar el botón anterior. Pero va como enlace discreto,
                no como botón grande al lado de la recogida. Si el API dice que
                no es el conductor asignado, no se vuelve a ofrecer. */}
            {!soloConductorAsignado &&
              (confirmando === 'entrega' ? (
                <ConfirmacionInline
                  pregunta="¿Confirmas que entregaste esta carga?"
                  onConfirmar={() => void ejecutarConfirmacion()}
                  onCancelar={() => setConfirmando(null)}
                />
              ) : (
                <Button
                  variant="ghost"
                  onClick={() => setConfirmando('entrega')}
                  disabled={entregando}
                  aria-label="Confirmar entrega sin haber confirmado la recogida"
                  data-testid="entrega-sin-recogida"
                  className="w-full"
                >
                  {entregando ? 'Confirmando…' : '¿Ya entregaste sin confirmar la recogida?'}
                </Button>
              ))}
          </>
        )}

        {fase === 'en_ruta' && (
          <>
            <output className="block rounded-md border border-neutral-200 bg-neutral-50 p-2 text-neutral-700 text-sm">
              Retiro confirmado. Cuando llegues a destino, confirma la entrega.
            </output>
            {destacado ? (
              // frente9-conductor salida 5: lo más frecuente en ruta, sin formulario.
              <section data-testid="avisos-en-ruta" aria-labelledby={`avisos-en-ruta-${a.id}`}>
                <h3
                  id={`avisos-en-ruta-${a.id}`}
                  className="mb-2 font-semibold text-neutral-600 text-xs uppercase tracking-wider"
                >
                  Si pasa algo, un toque
                </h3>
                <AvisosDeUnToque assignmentId={a.id} motivos={AVISOS_EN_RUTA} />
              </section>
            ) : null}
            {/* T10-23: sugerencia de eco-routing ante congestión (push + sondeo). */}
            {sugerenciasRuta && (
              <SugerenciaRutaCard
                assignmentId={a.id}
                destinoDireccion={a.trip.destination.address_raw}
                destinoCoords={extremos?.destino ?? null}
                respuestaDesdeNotificacion={respuestaNotificacion}
              />
            )}
            {!soloConductorAsignado &&
              (confirmando === 'entrega' || confirmando === 'entrega_lejos' ? (
                <ConfirmacionInline
                  pregunta={
                    confirmando === 'entrega_lejos'
                      ? '¿Confirmas la entrega sin estar en el destino? Quedará sin evidencia de posición.'
                      : '¿Confirmas que entregaste esta carga?'
                  }
                  onConfirmar={() => void ejecutarConfirmacion()}
                  onCancelar={() => setConfirmando(null)}
                >
                  <label className="block text-neutral-700 text-sm" htmlFor={`receptor-${a.id}`}>
                    Quién recibe (opcional)
                  </label>
                  <input
                    id={`receptor-${a.id}`}
                    data-testid="receptor-entrega"
                    type="text"
                    maxLength={120}
                    autoComplete="off"
                    value={receptor}
                    onChange={(event) => setReceptor(event.target.value)}
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2 py-2 text-base text-neutral-900"
                  />
                  <label
                    className="mt-3 block text-neutral-700 text-sm"
                    htmlFor={`foto-entrega-${a.id}`}
                  >
                    Foto de la entrega (opcional)
                  </label>
                  <input
                    id={`foto-entrega-${a.id}`}
                    data-testid="foto-entrega"
                    type="file"
                    accept="image/jpeg,image/png"
                    capture="environment"
                    onChange={(event) => setFoto(event.target.files?.[0] ?? null)}
                    className="mt-1 block w-full text-neutral-900 text-sm"
                  />
                </ConfirmacionInline>
              ) : (
                <>
                  <Button
                    variant="primary"
                    onClick={() => setConfirmando('entrega')}
                    disabled={entregando || !llegada.activa}
                    data-testid="confirmar-entrega"
                    className="w-full text-base"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    {entregando ? 'Confirmando…' : 'Confirmar entrega'}
                  </Button>
                  {!llegada.activa && (
                    <>
                      <p data-testid="entrega-espera-llegada" className="text-neutral-700 text-sm">
                        {llegada.comprobando
                          ? 'Comprobando si ya llegaste…'
                          : 'Se activa cuando llegues y el camión esté detenido.'}
                      </p>
                      <Button
                        variant="ghost"
                        onClick={() => setConfirmando('entrega_lejos')}
                        disabled={entregando}
                        data-testid="entregar-sin-destino"
                        className="w-full"
                      >
                        Entregar sin estar en el destino
                      </Button>
                    </>
                  )}
                </>
              ))}
            {destacado ? (
              // «Incidente» sigue disponible durante todo el trayecto.
              <AccionesViaje
                onRuta={() => setSenalRuta((valor) => valor + 1)}
                documentosAbiertos={documentosAbiertos}
                onDocumentos={() => setDocumentosAbiertos((valor) => !valor)}
                incidenteAbierto={incidenteAbierto}
                onIncidente={() => setIncidenteAbierto((valor) => !valor)}
                assignmentId={a.id}
                tripId={a.trip.id}
              />
            ) : null}
            <NavegacionEnPantalla
              etiqueta="Ir al destino"
              testId="navegar-destino"
              mapsTestId="abrir-maps-destino"
              address={a.trip.destination.address_raw}
              coords={extremos?.destino ?? null}
              polylineEncoded={polylineEncoded}
              cargandoRuta={ecoRoute.isPending === true && polylineEncoded == null}
              pausaGps={!hasTeltonika}
              abrirSignal={senalRuta}
              posicion={posicionCamion}
            />
          </>
        )}

        {voz && destacado && fase !== 'entregada' ? (
          <VozConductor
            fase={fase}
            onRetiro={() => {
              if (recogida.bloqueadaPorCambio) {
                return 'Hay un cambio pendiente. Espera la respuesta de tu transportista.';
              }
              setConfirmando('recogida');
              return undefined;
            }}
            onEntrega={() => {
              if (!llegada.activa) {
                return 'La entrega se activa cuando llegues y el camión esté detenido.';
              }
              setConfirmando('entrega');
              return undefined;
            }}
            onIncidente={() => {
              setIncidenteAbierto(true);
              return undefined;
            }}
            onRepetir={() => {
              const texto =
                fase === 'por_recoger'
                  ? `Tu próximo viaje va a ${a.trip.destination.address_raw}. El retiro es en ${a.trip.origin.address_raw}. Cuando la carga esté arriba del camión, confirma el retiro.`
                  : `Vas a ${a.trip.destination.address_raw}. Cuando llegues y el camión esté detenido, confirma la entrega.`;
              vozAlta.play(texto);
              return texto;
            }}
          />
        ) : null}
        {entregaError && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
          >
            {entregaError}
          </div>
        )}
        {fase === 'entregada' && !destacado && (
          // <output> ya tiene role=status implícito: el lector de pantalla
          // anuncia el cierre sin que haya que declararlo a mano. En la
          // tarjeta destacada el resultado va arriba, en el bloque de la fase.
          <>
            <output className="block rounded-md border border-success-200 bg-success-50 p-2 text-sm text-success-800">
              Entrega confirmada. ¡Gracias!
            </output>
            <ResultadoViaje assignmentId={a.id} />
          </>
        )}
        <ConductorChat assignmentId={a.id} readOnly={fase === 'entregada'} />
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Bloque superior del viaje destacado (`.specs/viaje-por-fases/` §3.4): cambia
 * con la fase. Próximo viaje y en camino muestran el retiro y la entrega; al
 * entregar, el resultado (`children`) ocupa ese lugar.
 */
function HeroViaje({
  assignment,
  fase,
  retiradoEn,
  entregadoEn,
  evidencia,
  children,
}: {
  assignment: DriverAssignment;
  fase: FaseViaje;
  retiradoEn: string | null;
  entregadoEn: string | null;
  evidencia: EvidenciaEntrega | null;
  children?: ReactNode;
}) {
  const origen =
    comunaDesdeDireccion(assignment.trip.origin.address_raw) ?? assignment.trip.origin.address_raw;
  const destino =
    comunaDesdeDireccion(assignment.trip.destination.address_raw) ??
    assignment.trip.destination.address_raw;
  const inicio = assignment.trip.pickup_window_start;
  const cuando = inicio ? partesCuando(inicio, new Date()) : null;
  const ventana = inicio
    ? `Ventana ${formatPickupWindow(inicio, assignment.trip.pickup_window_end)}${cuando ? ` · ${cuando.dia} ${cuando.hora}` : ''}`
    : null;
  const texto = textoFase('conductor', fase, {
    origen,
    destino,
    retiradoEn,
    entregadoEn,
    evidencia,
  });
  return (
    <div className="mb-4">
      <BloqueFase fase={fase} texto={texto}>
        {fase === 'entregado' ? (
          children
        ) : (
          <ol className="space-y-3">
            <li>
              <p className="font-semibold text-sm">Retiro · {origen}</p>
              <p className="text-primary-100 text-sm">{fase === 'en_camino' ? 'Listo' : ventana}</p>
            </li>
            <li>
              <p className="font-semibold text-sm">Entrega · {destino}</p>
            </li>
          </ol>
        )}
      </BloqueFase>
    </div>
  );
}

function AccionesViaje({
  onRuta,
  documentosAbiertos,
  onDocumentos,
  incidenteAbierto,
  onIncidente,
  assignmentId,
  tripId,
}: {
  onRuta: () => void;
  documentosAbiertos: boolean;
  onDocumentos: () => void;
  incidenteAbierto: boolean;
  onIncidente: () => void;
  assignmentId: string;
  tripId: string;
}) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" onClick={onRuta} className="text-xs">
          Cómo llegar
        </Button>
        <Button variant="secondary" onClick={onDocumentos} className="text-xs">
          Documentos
        </Button>
        <Button variant="secondary" onClick={onIncidente} className="text-xs">
          Incidente
        </Button>
      </div>
      {documentosAbiertos ? <DocumentosViajeConductor tripId={tripId} /> : null}
      {incidenteAbierto ? (
        <IncidentePanel assignmentId={assignmentId} onClose={onIncidente} />
      ) : null}
    </div>
  );
}

function formatPickupWindow(startIso: string, endIso: string | null): string {
  try {
    const start = new Date(startIso);
    const end = endIso ? new Date(endIso) : null;
    const fmt = new Intl.DateTimeFormat('es-CL', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    if (!end) {
      return fmt.format(start);
    }
    return `${fmt.format(start)} → ${fmt.format(end)}`;
  } catch {
    return startIso;
  }
}
