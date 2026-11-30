import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from '../lib/api-client.js';

/**
 * ¿Llegó el camión al destino y está detenido? (`.specs/viaje-por-fases/`
 * §3.3). La pantalla del conductor lo consulta en camino para activar
 * «Confirmar entrega». Misma regla que la evidencia que el API guarda al
 * confirmar (`POST /assignments/:id/llegada`; no escribe nada).
 */
export interface LlegadaDestino {
  estado: 'en_destino' | 'lejos' | 'sin_posicion' | 'sin_destino';
  distancia_m: number | null;
  detenido: boolean;
  puede_confirmar: boolean;
}

export const LLEGADA_POLL_MS = 10_000;

export interface PosicionTelefono {
  latitude: number;
  longitude: number;
  timestamp: string;
}

/**
 * `posicion` es la última que conoce el teléfono (camión sin equipo). Va en el
 * cuerpo: el reporte al servidor se espacia y la pantalla ya tiene el punto
 * siguiente. Se lee de un ref para que un punto nuevo no reinicie la consulta.
 */
export function useLlegadaDestino(
  assignmentId: string,
  enabled: boolean,
  posicion: PosicionTelefono | null = null,
) {
  const ultima = useRef(posicion);
  ultima.current = posicion;
  return useQuery({
    queryKey: ['assignments', assignmentId, 'llegada'],
    queryFn: () =>
      api.post<LlegadaDestino>(`/assignments/${assignmentId}/llegada`, {
        ...(ultima.current
          ? {
              posicion: {
                latitude: ultima.current.latitude,
                longitude: ultima.current.longitude,
                timestamp_device: ultima.current.timestamp,
              },
            }
          : {}),
      }),
    enabled,
    refetchInterval: LLEGADA_POLL_MS,
    // La respuesta de hace un rato no dice dónde está el camión ahora.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/**
 * Decide si «Confirmar entrega» está activo. Mientras llega la primera
 * respuesta se espera; si la consulta falla no hay con qué comprobar y el
 * botón queda activo (la entrega saldrá declarada sin evidencia de posición).
 */
export function entregaActiva(q: {
  data?: LlegadaDestino | undefined;
  isError: boolean;
  isPending: boolean;
}): { activa: boolean; comprobando: boolean } {
  if (q.data) {
    return { activa: q.data.puede_confirmar, comprobando: false };
  }
  if (q.isError) {
    return { activa: true, comprobando: false };
  }
  return { activa: false, comprobando: q.isPending };
}
