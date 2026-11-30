/**
 * Vistas de `/app/viajes` (`.specs/frente5-fusion-pantallas` §3). Vive fuera
 * de la pantalla para que el router valide `?vista=` sin cargar su chunk.
 */
export const VISTAS_VIAJES = ['hoy', 'proximos', 'entregados', 'pagos'] as const;
export type VistaViajes = (typeof VISTAS_VIAJES)[number];

/** `?vista=` de `/app/viajes`. «Hoy» no se escribe; un valor desconocido cae en «Hoy». */
export function searchViajes(search: Record<string, unknown>): { vista?: VistaViajes } {
  const vista = VISTAS_VIAJES.find((v) => v === search.vista);
  return vista && vista !== 'hoy' ? { vista } : {};
}
