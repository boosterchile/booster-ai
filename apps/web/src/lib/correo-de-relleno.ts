/**
 * Una cuenta creada solo con RUT lleva un correo de relleno bajo
 * `@boosterchile.invalid` (dominio que no existe). No es el correo de la
 * persona y no se le muestra a su empresa
 * (`.specs/defectos-recorrido-2026-12-08` SC4).
 */
export function esCorreoDeRelleno(correo: string): boolean {
  return correo.trim().toLowerCase().endsWith('@boosterchile.invalid');
}
