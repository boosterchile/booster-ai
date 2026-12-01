import {
  type CambioPendienteOficina,
  CambioPropuestoCard,
} from '../components/cambios/CambioPropuestoCard.js';
import { DatosLibresViaje } from '../components/viaje/DatosLibresViaje.js';
/**
 * /app/asignaciones/:id — pantalla carrier-side de un assignment activo.
 *
 * El transportista entra acá después de aceptar una oferta. Le muestra:
 *   - Header con tracking_code + estado del trip + ruta
 *   - Mapa con la ubicación actual del vehículo (reusa LiveTrackingScreen
 *     pattern)
 *   - Botón "Marcar entrega completada" (POD fallback — el shipper es
 *     canónico, ver P2.c)
 *   - ChatPanel embebido fullscreen (P3.e) — comunicación con el shipper
 *
 * Para v1 usamos un layout simple: header + chat. Sin mapa todavía
 * (separado en P3.f.bonus si hay tiempo). El mapa carrier ya existe en
 * /app/vehiculos/:id/live como surface separada.
 */

import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { ChatPanel } from '../components/chat/ChatPanel.js';
import { PushSubscribeBanner } from '../components/chat/PushSubscribeBanner.js';
import { CobraHoyButton } from '../components/cobra-hoy/CobraHoyButton.js';
import { DesistirDelViaje } from '../components/desistimiento/DesistirDelViaje.js';
import { comunaDesdeDireccion } from '../components/inicio-transportista/modelo.js';
import { AssignmentEcoRouteCard } from '../components/scoring/AssignmentEcoRouteCard.js';
import { BehaviorScoreCard } from '../components/scoring/BehaviorScoreCard.js';
import { DeliveryConfirmCard } from '../components/scoring/DeliveryConfirmCard.js';
import { DriverAssignmentCard } from '../components/scoring/DriverAssignmentCard.js';
import { IncidentReportCard } from '../components/scoring/IncidentReportCard.js';
import { TrazaCargaCard } from '../components/scoring/TrazaCargaCard.js';
import { CertificadoDelServicio } from '../components/servicio/CertificadoDelServicio.js';
import { TransportDocumentsPanel } from '../components/transport-documents/TransportDocumentsPanel.js';
import { BloqueFase } from '../components/viaje/BloqueFase.js';
import { FotoEntrega } from '../components/viaje/FotoEntrega.js';
import { api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { esConductorDelViaje } from '../lib/es-conductor-del-viaje.js';
import { type EvidenciaEntrega, faseDeViaje, textoFase } from '../lib/fase-viaje.js';

interface AssignmentDetail {
  trip_request: {
    id: string;
    tracking_code: string;
    status: string;
    origin: { address_raw: string; region_code: string };
    destination: { address_raw: string; region_code: string };
    cargo_type: string;
    cargo_weight_kg: number;
    shipper_legal_name: string | null;
    pickup_window_start?: string | null;
    pickup_window_end?: string | null;
    /** editar-anular-cargas §12-P4 — datos libres que fija el generador. */
    consignee?: { name: string | null; phone_e164: string | null } | null;
    notes?: string | null;
    reference?: string | null;
    /**
     * editar-anular-cargas §6.11: la oficina recibe el diff completo; el
     * conductor solo `{ existe, creado_en }`.
     */
    cambio_pendiente?:
      | (Partial<CambioPendienteOficina> & { existe: true; creado_en: string })
      | null;
  };
  assignment: {
    id: string;
    status: string;
    empresa_id?: string | null;
    empresa_legal_name: string | null;
    vehicle_id: string | null;
    vehicle_plate: string | null;
    vehicle_status?: string | null;
    vehicle_type: string | null;
    vehicle_capacity_kg?: number | null;
    driver_user_id: string | null;
    driver_name: string | null;
    /** viaje-por-fases §3.4: horas y evidencia para el bloque de la fase. */
    picked_up_at?: string | null;
    delivered_at?: string | null;
    evidencia_entrega?: EvidenciaEntrega | null;
    /** Última posición del vehículo; la ruta sugerida se dibuja desde ahí. */
    ubicacion_actual?: { latitude: number | null; longitude: number | null } | null;
    cancelled_at?: string | null;
    cancelled_by_actor?: string | null;
    cancellation_reason?: string | null;
  };
}

export function AsignacionDetalleRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        const isCarrier = ctx.me.active_membership?.empresa?.is_transportista ?? false;
        if (!isCarrier) {
          return (
            <div className="mx-auto max-w-2xl px-6 py-12">
              <div className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
                <h2 className="font-semibold text-neutral-900 text-xl">Sin permisos</h2>
                <p className="mt-2 text-neutral-600 text-sm">
                  Esta pantalla es para empresas que operan como transportistas.
                </p>
                <Link to="/app" className="mt-4 inline-block text-primary-600 underline">
                  Volver al inicio
                </Link>
              </div>
            </div>
          );
        }
        const flags = flagsDe(ctx.me);
        return (
          <AsignacionDetallePage
            canWriteDocs={flags.documentos}
            puedeAsignar={flags.asignar}
            puedeCobraHoy={flags.pedirCobraHoy}
            puedeResponderCambio={flags.responderCambioCarga}
            viewerUserId={ctx.me.user.id}
          />
        );
      }}
    </ProtectedRoute>
  );
}

function AsignacionDetallePage({
  canWriteDocs,
  puedeAsignar,
  puedeCobraHoy,
  puedeResponderCambio,
  viewerUserId,
}: {
  canWriteDocs: boolean;
  puedeAsignar: boolean;
  puedeCobraHoy: boolean;
  puedeResponderCambio: boolean;
  viewerUserId: string;
}) {
  const { id: assignmentId } = useParams({ strict: false }) as { id: string };

  // GET /assignments/:id devuelve trip + assignment metadata.
  // Auth carrier owner se valida server-side (403 si la membership activa
  // no es dueña de este assignment).
  const tripQ = useQuery<AssignmentDetail>({
    queryKey: ['assignment-detail', assignmentId],
    queryFn: () => api.get<AssignmentDetail>(`/assignments/${assignmentId}`),
  });

  const trip = tripQ.data?.trip_request;
  const assignment = tripQ.data?.assignment;
  const tripCode = trip?.tracking_code ?? assignmentId.slice(0, 8);
  const subtitle = trip
    ? `${trip.origin.address_raw} → ${trip.destination.address_raw}`
    : undefined;
  const isClosed = trip?.status === 'entregado' || trip?.status === 'cancelado';
  // Phase 4 PR-K4 — confirmación de entrega via voz hands-free.
  // Surface visible mientras el trip está activo (asignado | en_proceso).
  const isConfirmable = trip?.status === 'asignado' || trip?.status === 'en_proceso';
  // Entrega e incidente son de quien conduce este viaje (el usuario
  // asignado). El rol de la empresa no alcanza: un dueño que no es ese
  // conductor administra, no maneja.
  // ADR-029 v1 / ADR-032 — "Cobra hoy" sólo aplica cuando el viaje ya
  // fue entregado. El service backend valida liquidación + flag; si el
  // flag está off, el modal muestra mensaje claro. Si no hay liquidación
  // (todavía no se calculó), el modal explica que falta ese paso.
  const isDelivered = trip?.status === 'entregado';
  const fase = trip ? faseDeViaje(trip.status) : null;
  const ubicacion = assignment?.ubicacion_actual;
  const posicionCamion =
    ubicacion?.latitude != null && ubicacion.longitude != null
      ? { lat: ubicacion.latitude, lng: ubicacion.longitude }
      : null;
  const otroLado = trip?.shipper_legal_name ?? 'generador de carga';
  // Paso de asignación: el viaje sigue `asignado` y todavía no hay conductor.
  // Ahí el transportista solo elige camión y conductor. La ejecución del
  // viaje (ruta, entrega, incidentes, documentos, chat) vuelve cuando ya
  // hay conductor, o si el viaje ya avanzó o se cerró.
  const enPasoAsignacion =
    assignment != null && assignment.driver_user_id == null && assignment.status === 'asignado';
  const mostrarEjecucion = assignment != null && !enPasoAsignacion;
  const conduceEsteViaje = esConductorDelViaje(viewerUserId, assignment?.driver_user_id);

  return (
    <div className="flex h-screen flex-col bg-neutral-100">
      {/* Header global. El inset va en este <header> aunque no haya banner
          (push ya concedido o descartado): si no, en la PWA de iOS el título
          queda bajo la barra de estado. El banner no suma otro pt-safe. */}
      <header
        className="border-neutral-200 border-b bg-white pt-safe"
        data-testid="asignacion-header"
      >
        <PushSubscribeBanner reservaInset={false} />
        <div className="flex items-center gap-3 px-4 py-3">
          <Link
            to="/app/ofertas"
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100"
            aria-label="Volver a ofertas"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </Link>
          <div>
            <h1 className="font-semibold text-neutral-900">Asignación</h1>
            <p className="text-neutral-500 text-xs">Carga {tripCode}</p>
          </div>
        </div>
      </header>

      {/* Asignar conductor — visible mientras el assignment esté
          mutable (asignado | recogido). Antes de aceptar este componente
          no existía: el flow accept-offer creaba la assignment con
          driver_user_id=NULL y no había forma de setearlo después.
          Sin conductor asignado, el endpoint /assignments/:id/driver-position
          rechaza con 403 y el conductor no puede reportar GPS. */}
      {/* viaje-por-fases §3.4: el bloque de la fase abre el contenido. */}
      {trip && assignment && fase && (
        <div className="bg-white px-4 py-3">
          <BloqueFase
            fase={fase}
            texto={textoFase('transportista', fase, {
              origen: comunaDesdeDireccion(trip.origin.address_raw) ?? trip.origin.address_raw,
              destino:
                comunaDesdeDireccion(trip.destination.address_raw) ?? trip.destination.address_raw,
              retiradoEn: assignment.picked_up_at ?? null,
              entregadoEn: assignment.delivered_at ?? null,
              conductor: assignment.driver_name,
              evidencia: assignment.evidencia_entrega ?? null,
            })}
          />
        </div>
      )}

      {/* foto-entrega §4: la foto que adjuntó quien condujo. */}
      {assignment?.evidencia_entrega?.tiene_foto && (
        <div className="bg-white px-4 pb-3">
          <FotoEntrega ruta={`/assignments/${assignmentId}/evidencia-entrega/foto`} />
        </div>
      )}

      {/* editar-anular-cargas §9: el cambio propuesto va debajo de la fase. */}
      {trip?.cambio_pendiente?.id &&
        trip.cambio_pendiente.cambios &&
        trip.cambio_pendiente.valores_anteriores && (
          <CambioPropuestoCard
            assignmentId={assignmentId}
            cambio={{
              id: trip.cambio_pendiente.id,
              cambios: trip.cambio_pendiente.cambios,
              valores_anteriores: trip.cambio_pendiente.valores_anteriores,
              creado_en: trip.cambio_pendiente.creado_en,
            }}
            puedeResponder={puedeResponderCambio}
            vehiclePlate={assignment?.vehicle_plate ?? null}
            vehicleCapacityKg={assignment?.vehicle_capacity_kg ?? null}
          />
        )}

      {assignment?.status === 'cancelado' &&
        assignment.cancelled_by_actor === 'generador_carga' &&
        assignment.cancelled_at && (
          <output
            data-testid="cancelado-por-generador"
            className="block border-danger-200 border-b bg-danger-50 px-4 py-3 text-danger-900 text-sm"
          >
            Cancelado por el generador el{' '}
            {new Date(assignment.cancelled_at).toLocaleString('es-CL', {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'America/Santiago',
            })}
            {assignment.cancellation_reason ? `: ${assignment.cancellation_reason}` : ''}
          </output>
        )}

      {/* ADR-095 §4: quien gestiona la empresa puede desistir antes del retiro. */}
      {assignment && trip && puedeAsignar && assignment.status === 'asignado' && (
        <DesistirDelViaje
          assignmentId={assignmentId}
          trackingCode={trip.tracking_code}
          inicioVentana={trip.pickup_window_start}
        />
      )}

      {/* Una asignación cancelada ya no se reasigna (editar-anular-cargas §9). */}
      {assignment && puedeAsignar && assignment.status !== 'cancelado' && (
        <DriverAssignmentCard
          assignmentId={assignmentId}
          currentDriverName={assignment.driver_name}
          currentVehicleId={assignment.vehicle_id}
          currentVehiclePlate={assignment.vehicle_plate}
          currentVehicleStatus={assignment.vehicle_status ?? null}
          carrierEmpresaId={assignment.empresa_id ?? null}
          assignmentStatus={assignment.status}
        />
      )}

      {mostrarEjecucion && (
        <div data-testid="asignacion-ejecucion" className="flex min-h-0 flex-1 flex-col">
          {/* editar-anular-cargas §12-P4: contacto, notas y referencia del generador. */}
          {!isClosed && tripQ.data && (
            <DatosLibresViaje
              consignee={tripQ.data.trip_request.consignee ?? null}
              notes={tripQ.data.trip_request.notes ?? null}
              reference={tripQ.data.trip_request.reference ?? null}
            />
          )}

          {/* Phase 1 PR-H5 — Ruta eco-eficiente sugerida (post-accept).
          Collapsed por default; el driver expande on-tap para ver la
          polyline de Routes API sobre el mapa. Cierra el loop
          carrier→driver: misma ruta que vio antes de aceptar, ahora
          disponible durante el viaje para navegación consciente de
          huella. Visible para cualquier trip activo o entregado (la
          ruta sigue siendo informativa post-entrega para revisar). */}
          {/* mapa-unico-viaje §3: un solo mapa. Con el viaje asignado, la ruta
          sugerida (desde el camión si se conoce su posición); con la carga
          retirada o entregada, solo el recorrido real, que ya dibuja la
          ruta esperada. */}
          {trip?.status === 'asignado' && (
            <AssignmentEcoRouteCard assignmentId={assignmentId} posicion={posicionCamion} />
          )}

          {/* Capa 2 — recorrido REAL de la carga (traza + ruta esperada + resumen).
          Collapsed por default (mapa pesado); expand-on-tap fetches la traza.
          Útil durante el viaje y post-entrega para revisar el recorrido real.
          Solo con vehículo asignado (si no, no hay telemetría posible). */}
          {tripQ.data?.assignment && trip?.status !== 'asignado' && (
            <TrazaCargaCard assignmentId={assignmentId} />
          )}

          {/* Confirmación de entrega (voz + botón). Solo quien conduce
          este viaje. Doble confirmación dentro del componente. */}
          {isConfirmable && conduceEsteViaje && <DeliveryConfirmCard assignmentId={assignmentId} />}

          {/* Incidente operacional. Misma compuerta: el administrador
          de la empresa no reporta un viaje que maneja otra persona. */}
          {isConfirmable && conduceEsteViaje && <IncidentReportCard assignmentId={assignmentId} />}

          {/* Behavior score card — Phase 2 PR-I5. Solo se muestra cuando
          el trip está cerrado, porque el score se calcula post-entrega.
          Para trips en curso, el componente igual maneja el estado
          "no disponible" pero lo escondemos para no agregar ruido a
          la surface activa. */}
          {/* `.specs/frente2-cierre` §3.3: la huella y el certificado del servicio entregado. */}
          {isDelivered && <CertificadoDelServicio assignmentId={assignmentId} />}
          {isClosed && <BehaviorScoreCard assignmentId={assignmentId} />}

          {/* ADR-029 v1 / ADR-032 — Botón "Cobra hoy" para el carrier una
          vez que el viaje fue entregado. El service backend valida
          flag + liquidación + shipper credit; si el flag está off
          (entornos no-prod por default), el modal lo comunica. */}
          {isDelivered && puedeCobraHoy && (
            <div className="border-neutral-200 border-b bg-white px-4 py-3">
              <div className="flex flex-col gap-1">
                <span className="font-medium text-neutral-700 text-sm">Pronto pago disponible</span>
                <span className="text-neutral-500 text-xs">
                  Recibe el monto neto del viaje hoy mismo, descontando una tarifa transparente.
                </span>
                <div className="mt-2">
                  <CobraHoyButton asignacionId={assignmentId} />
                </div>
              </div>
            </div>
          )}

          {/* Gestor documental F4-4a — tripId es el viaje, no el assignment.
              Un servicio cancelado ya no recibe documentos (editar-anular-cargas §9). */}
          {trip?.id && assignment?.status !== 'cancelado' && (
            <TransportDocumentsPanel tripId={trip.id} canWrite={canWriteDocs} />
          )}

          {/* ChatPanel fullscreen (sin onClose porque acá es la surface dedicada) */}
          <div className="flex-1 overflow-hidden">
            <ChatPanel
              assignmentId={assignmentId}
              title={`Chat con ${otroLado}`}
              {...(subtitle ? { subtitle } : {})}
              readOnly={isClosed}
            />
          </div>
        </div>
      )}
    </div>
  );
}
