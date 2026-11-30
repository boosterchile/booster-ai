import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api-client.js';
import {
  LIVE_TRACKING_FETCH,
  LIVE_TRACKING_QUERY,
  type PositionSource,
  isLiveTrackingStatus,
} from '../lib/live-tracking.js';
import type { PresentacionHuella } from '../lib/presentacion-huella.js';
import { useRefetchWhenVisible } from './use-refetch-when-visible.js';

/**
 * Hook que consume el endpoint público de tracking del consignee/shipper
 * (Phase 5 PR-L4).
 *
 * El endpoint NO requiere auth — el `api` client igual injecta
 * Authorization si el usuario está logueado, pero el handler server-side
 * no lo lee. La defensa es la opacidad del token UUID v4.
 *
 * Auto-poll: cuando el trip está activo (asignado | en_proceso) la
 * posición se vuelve a pedir cada 30s, también con la pestaña en segundo
 * plano, y al volver a primer plano (Safari móvil pausa los timers).
 * El fetch va con `cache: 'no-store'`. Cuando el trip está cerrado
 * (entregado | cancelado) el polling baja a 5min — la posición ya no cambia.
 */

/** Espejo del shape del response server-side (apps/api/src/services/get-public-tracking.ts). */
export type PublicTrackingPosition = {
  timestamp: string;
  latitude: number;
  longitude: number;
  speed_kmh: number | null;
};

export interface PublicTrackingProgress {
  avg_speed_kmh_last_15min: number | null;
  last_position_age_seconds: number | null;
}

export interface PublicTrackingFoundResponse {
  status: 'found';
  trip: {
    tracking_code: string;
    status: string;
    origin_address: string;
    destination_address: string;
    cargo_type: string;
  };
  vehicle: {
    /** Sin vehículo declarado: `'por_asignar'`. */
    type: string;
    plate_partial: string | null;
  };
  position: PublicTrackingPosition | null;
  /**
   * Fuente de `position`: GPS del vehículo o teléfono del conductor. Opcional:
   * un API anterior a `tracking-live-unificado` no lo envía.
   */
  position_source?: PositionSource | null;
  progress: PublicTrackingProgress;
  eta_minutes: number | null;
  /**
   * viaje-por-fases §3.5 — solo con el viaje entregado. `con_evidencia_posicion`
   * null = sin dato. Opcional: un API anterior no lo envía.
   */
  entrega?: { entregado_en: string | null; con_evidencia_posicion: boolean | null } | null;
  /** Huella del viaje entregado con la presentación de su sello. */
  huella?: { kg_co2e: number; presentacion: PresentacionHuella } | null;
}

/** 30s para trips activos: tope del requisito de seguimiento en vivo. */
const POLL_ACTIVE_MS = 30_000;
/** 5min para trips cerrados — la posición no cambia. */
const POLL_CLOSED_MS = 300_000;

/** 404 = token no existe; 410 = expirado. Ninguno cambia al reintentar. */
function isTokenGone(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 410);
}

export function usePublicTracking(token: string, opts: { enabled?: boolean } = {}) {
  const enabled = opts.enabled !== false && token.length > 0;
  const query = useQuery<PublicTrackingFoundResponse>({
    queryKey: ['public-tracking', token],
    queryFn: () =>
      api.get<PublicTrackingFoundResponse>(`/public/tracking/${token}`, LIVE_TRACKING_FETCH),
    enabled,
    refetchInterval: (query) => {
      if (isTokenGone(query.state.error)) {
        return false;
      }
      const data = query.state.data;
      if (!data) {
        return POLL_ACTIVE_MS;
      }
      return isLiveTrackingStatus(data.trip.status) ? POLL_ACTIVE_MS : POLL_CLOSED_MS;
    },
    ...LIVE_TRACKING_QUERY,
    retry: (failureCount, error) => {
      if (isTokenGone(error)) {
        return false;
      }
      return failureCount < 2;
    },
  });
  useRefetchWhenVisible(() => void query.refetch(), enabled);
  return query;
}
