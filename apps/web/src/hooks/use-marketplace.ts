import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api-client.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';

/** Shape de GET /marketplace/viajes-abiertos (BARH-23). */
export interface ViajeAbiertoPayload {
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
  /** ADR-095: en `elijo_yo` reclamar es postular. Ausente en un API anterior. */
  forma_asignacion?: string;
  plazo_eleccion_hasta?: string | null;
  /** «Pido ofertas»: el tope, ya convertido a lo que recibe el transportista. */
  maximo_a_recibir_clp?: number | null;
}

interface ViajesAbiertosResponse {
  viajes: ViajeAbiertoPayload[];
}

interface ReclamarResponse {
  origen: 'reclamo';
  /** ADR-095: true cuando el reclamo quedó como postulación. */
  postulada?: boolean;
  offer: { id: string; status: string; responded_at: string | null };
  assignment: {
    id: string;
    trip_request_id: string;
    status: string;
    agreed_price_clp: number;
    accepted_at: string;
  } | null;
  superseded_offer_ids: string[];
}

export function useViajesAbiertos(opts: { enabled?: boolean } = {}) {
  const scope = useEmpresaScope();
  return useQuery<ViajesAbiertosResponse>({
    queryKey: scope.key('offers', 'viajes-abiertos'),
    queryFn: () => api.get<ViajesAbiertosResponse>('/marketplace/viajes-abiertos', scope.init),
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

export function useReclamarViajeMutation() {
  const queryClient = useQueryClient();
  const scope = useEmpresaScope();
  return useMutation<ReclamarResponse, ApiError, { viajeId: string; precioNetoClp?: number }>({
    mutationFn: ({ viajeId, precioNetoClp }) =>
      api.post<ReclamarResponse>(
        `/marketplace/viajes/${viajeId}/reclamar`,
        precioNetoClp !== undefined ? { precio_neto_clp: precioNetoClp } : {},
        scope.init,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
    },
  });
}
