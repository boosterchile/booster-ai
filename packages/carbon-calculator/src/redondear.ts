/**
 * Redondeo único del motor (`.specs/huella-fuente-unica`, criterio 5). Reemplaza
 * los `round2`, `round3` y `round5` que repetían los modos, el empty backhaul y
 * la huella por ruta, con el mismo resultado exacto: `10 ** d` es una potencia
 * de diez exacta en coma flotante para d ≤ 22, así que
 * `Math.round(n * 10 ** d) / 10 ** d` da el mismo número que
 * `Math.round(n * 100) / 100` y sus pares.
 */
export function redondear(valor: number, decimales: 2 | 3 | 5): number {
  const escala = 10 ** decimales;
  return Math.round(valor * escala) / escala;
}
