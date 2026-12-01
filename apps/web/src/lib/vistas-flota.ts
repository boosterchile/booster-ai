/**
 * Vistas de `/app/flota` (`.specs/frente5-fusion-pantallas` §1). Vive fuera de
 * la pantalla para que el router valide `?vista=` sin cargar su chunk.
 */
export const VISTAS_FLOTA = ['combustible', 'documentos', 'mantenciones', 'mapa'] as const;
export type VistaFlota = (typeof VISTAS_FLOTA)[number];

/** `?vista=` de `/app/flota`. Un valor desconocido se descarta. */
export function searchFlota(search: Record<string, unknown>): { vista?: VistaFlota } {
  const vista = VISTAS_FLOTA.find((v) => v === search.vista);
  return vista ? { vista } : {};
}
