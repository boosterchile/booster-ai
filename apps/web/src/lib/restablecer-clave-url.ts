/** Dirección absoluta de `/restablecer-clave`, para entregarla junto al código. */
export function urlRestablecerClave(origin: string = window.location.origin): string {
  return `${origin}/restablecer-clave`;
}
