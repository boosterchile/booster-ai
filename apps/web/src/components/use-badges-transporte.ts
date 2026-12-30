import { useQuery } from '@tanstack/react-query';
import {
  fetchAsignaciones,
  fetchCumplimiento,
  fetchOfertasPendientes,
} from '../lib/consultas-transportista.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import { esErrorDeRed } from '../lib/error-de-red.js';

export interface BadgeNav {
  n: number;
  tono: 'warning' | 'danger';
}

function contarOfertas(data: { offers: readonly unknown[] }): number {
  return data.offers.length;
}

export function contarSinConductor(filas: readonly { driver: unknown; status: string }[]): number {
  // `/assignments` también trae las canceladas por el generador (72 h): no se despachan.
  return filas.filter((fila) => fila.driver == null && fila.status !== 'cancelado').length;
}

/** La cifra de documentos pendientes, la misma de Flota, el Inicio y Cumplimiento. */
function contarPendientes(data: { resumen: { total_pendientes: number } }): number {
  return data.resumen.total_pendientes;
}

/** Reintentos ante un corte de red: los conteos del menú no merecen más. */
export const REINTENTOS_RED_BADGES = 2;

/**
 * Solo un error de red se reintenta, y a lo más `REINTENTOS_RED_BADGES` veces
 * (con la espera exponencial por defecto de TanStack Query: 1 s, 2 s). Una
 * respuesta HTTP de error o una respuesta inválida no se reintenta: repetirla
 * da lo mismo y el error tiene que verse.
 */
export function reintentarBadge(failureCount: number, error: unknown): boolean {
  return esErrorDeRed(error) && failureCount < REINTENTOS_RED_BADGES;
}

function badge(n: number | undefined, tono: BadgeNav['tono']): BadgeNav | null {
  if (n == null || n <= 0) {
    return null;
  }
  return { n, tono };
}

/**
 * Conteos de Ofertas, Servicios y Cumplimiento para el sidebar.
 * Reusa las claves y la forma de caché de esas pantallas. Sin endpoint nuevo.
 */
export function useBadgesTransporte(enabled: boolean): {
  ofertas: BadgeNav | null;
  servicios: BadgeNav | null;
  cumplimiento: BadgeNav | null;
} {
  const scope = useEmpresaScope();

  const ofertasQ = useQuery({
    queryKey: scope.key('offers', 'mine', 'pendiente'),
    queryFn: () => fetchOfertasPendientes(scope.init),
    select: contarOfertas,
    enabled,
    retry: reintentarBadge,
    staleTime: 15_000,
  });

  const serviciosQ = useQuery({
    queryKey: scope.key('assignments', 'empresa'),
    queryFn: () => fetchAsignaciones(scope.init),
    select: contarSinConductor,
    enabled,
    retry: reintentarBadge,
  });

  const cumplimientoQ = useQuery({
    queryKey: scope.key('cumplimiento'),
    queryFn: () => fetchCumplimiento(scope.init),
    select: contarPendientes,
    enabled,
    retry: reintentarBadge,
  });

  return {
    ofertas: badge(ofertasQ.data, 'warning'),
    servicios: badge(serviciosQ.data, 'danger'),
    cumplimiento: badge(cumplimientoQ.data, 'danger'),
  };
}
