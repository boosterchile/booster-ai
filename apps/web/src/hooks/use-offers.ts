import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api-client.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import type { OfferStatus } from '../lib/estados-carga.js';

/**
 * Tipos espejados del shape que devuelve el api en GET /offers/mine.
 * Slice futuro: generar desde shared-schemas para evitar duplicación.
 */
export interface OfferTripRequestPayload {
  id: string;
  tracking_code: string;
  status: string;
  origin_address_raw: string;
  origin_region_code: string | null;
  destination_address_raw: string;
  destination_region_code: string | null;
  cargo_type: string;
  cargo_weight_kg: number | null;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  /** ADR-095: en `elijo_yo` aceptar es postular. Ausente en un API anterior. */
  forma_asignacion?: string;
  /** Hasta cuándo elige el generador. */
  plazo_eleccion_hasta?: string | null;
}

export type { OfferStatus } from '../lib/estados-carga.js';

export interface OfferPayload {
  id: string;
  status: OfferStatus;
  /** Score 0-1 (de-normalizado del entero ×1000 que guarda el DB). */
  score: number;
  proposed_price_clp: number;
  suggested_vehicle_id: string | null;
  /**
   * Cómo saldrá la huella con el camión sugerido (`.specs/frente2-cierre` D4).
   * Null sin camión sugerido; ausente en respuestas viejas.
   */
  anticipo_huella?: { presentacion: 'medido_teltonika' | 'estimado'; frase: string } | null;
  sent_at: string;
  expires_at: string;
  responded_at: string | null;
  rejection_reason: string | null;
  trip_request: OfferTripRequestPayload;
}

interface OffersListResponse {
  offers: OfferPayload[];
}

interface AcceptResponse {
  /** ADR-095: true cuando la oferta quedó postulada y no hay asignación todavía. */
  postulada?: boolean;
  offer: { id: string; status: string; responded_at: string };
  assignment: {
    id: string;
    trip_request_id: string;
    status: string;
    agreed_price_clp: number;
    accepted_at: string;
  } | null;
  superseded_offer_ids: string[];
}

interface RejectResponse {
  offer: {
    id: string;
    status: string;
    responded_at: string;
    rejection_reason: string | null;
  };
}

export function useOffersMine(
  opts: {
    status?: OfferStatus;
    enabled?: boolean;
  } = {},
) {
  const status = opts.status ?? 'pendiente';
  const scope = useEmpresaScope();
  return useQuery<OffersListResponse>({
    queryKey: scope.key('offers', 'mine', status),
    queryFn: () => api.get<OffersListResponse>(`/offers/mine?status=${status}`, scope.init),
    enabled: opts.enabled ?? true,
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/**
 * Eco preview de una oferta — emisiones estimadas pre-accept.
 * Consume GET /offers/:id/eco-preview (Phase 1 PR-H3).
 *
 * Se fetcha LAZY (enabled debe ser true) para evitar disparar una
 * llamada Routes API por cada offer en el list. La OfferCard la
 * habilita cuando el carrier hace click en "Ver impacto ambiental".
 */
export interface EcoPreviewResponse {
  trip_request_id: string;
  suggested_vehicle_id: string | null;
  distance_km: number;
  duration_s: number | null;
  fuel_liters_estimated: number | null;
  emisiones_kgco2e_wtw: number;
  emisiones_kgco2e_ttw: number;
  emisiones_kgco2e_wtt: number;
  intensidad_gco2e_por_tonkm: number;
  precision_method: 'exacto_canbus' | 'modelado' | 'por_defecto';
  data_source: 'routes_api' | 'tabla_chile';
  /**
   * Phase 1 PR-H4 — polyline encoded (Google's Encoded Polyline format)
   * de la ruta sobre la que se calculó el preview. Solo presente cuando
   * `data_source === 'routes_api'`. Permite a la UI mostrar visualmente
   * la ruta sugerida (no solo emisiones numéricas).
   */
  polyline_encoded: string | null;
  glec_version: string;
  generated_at: string;
}

export function useEcoPreview(offerId: string, opts: { enabled?: boolean } = {}) {
  return useQuery<EcoPreviewResponse>({
    queryKey: ['offers', 'eco-preview', offerId],
    queryFn: () => api.get<EcoPreviewResponse>(`/offers/${offerId}/eco-preview`),
    enabled: opts.enabled ?? false,
    // 5 min de cache — el preview es deterministic salvo cambios de
    // tráfico en Routes API. Si el carrier revisita la misma oferta no
    // re-paga la llamada.
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 2;
    },
  });
}

export function useAcceptOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation<AcceptResponse, ApiError, { offerId: string }>({
    mutationFn: ({ offerId }) => api.post<AcceptResponse>(`/offers/${offerId}/accept`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
    },
  });
}

export function useRejectOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation<RejectResponse, ApiError, { offerId: string; reason?: string }>({
    mutationFn: ({ offerId, reason }) =>
      api.post<RejectResponse>(`/offers/${offerId}/reject`, reason ? { reason } : {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
    },
  });
}

/** ADR-095 §2: retirar una postulación que el generador todavía no eligió. */
export function useRetirarPostulacionMutation() {
  const queryClient = useQueryClient();
  return useMutation<{ offer: { id: string; status: string } }, ApiError, { offerId: string }>({
    mutationFn: ({ offerId }) => api.post(`/offers/${offerId}/retirar`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
    },
  });
}

/** Una carga en que el generador elige entre quienes postulan. */
export function esPostulacion(viaje: { forma_asignacion?: string }): boolean {
  return viaje.forma_asignacion === 'elijo_yo';
}

/** «martes 2 de diciembre, 15:00», en hora de Santiago. */
export function plazoEnPalabras(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) {
    return null;
  }
  return fecha.toLocaleString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Santiago',
  });
}
