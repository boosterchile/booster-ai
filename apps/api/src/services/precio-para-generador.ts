/**
 * Lo que el generador ve del precio de un viaje asignado (ADR-094 §1 y
 * ADR-095 §3: «el generador ve `P` más IVA. Nunca ve `R`»).
 *
 * En una carga que congeló tasa, la asignación y su evento guardan lo que
 * recibe el transportista. Hacia el generador sale el precio del viaje.
 * En una carga sin tasa congelada los dos montos son el mismo y nada cambia.
 *
 * Funciones puras.
 */

/** Claves de los eventos del viaje que llevan lo que recibe el transportista. */
const CLAVES_DEL_TRANSPORTISTA = ['agreed_price_clp'] as const;

export function precioAcordadoParaGenerador(input: {
  /** `viajes.comision_pct_aplicada`. Null = carga sin tasa congelada. */
  comisionPctAplicada: string | null;
  /** `viajes.precio_propuesto_clp`. */
  precioViajeClp: number | null;
  /** `asignaciones.precio_acordado_clp`: lo que recibe el transportista. */
  acordadoConTransportistaClp: number;
}): number {
  if (input.comisionPctAplicada === null) {
    return input.acordadoConTransportistaClp;
  }
  if (input.precioViajeClp === null) {
    // Una carga asignada con tasa congelada siempre tiene precio del viaje.
    // Entregar el otro monto sería filtrar lo que recibe el transportista.
    throw new Error('carga asignada con tasa congelada y sin precio del viaje');
  }
  return input.precioViajeClp;
}

/** Los eventos del viaje, sin lo que recibe el transportista si hay tasa congelada. */
export function eventosParaGenerador<E extends { payload: unknown }>(
  eventos: E[],
  comisionPctAplicada: string | null,
): E[] {
  if (comisionPctAplicada === null) {
    return eventos;
  }
  return eventos.map((evento) => {
    const { payload } = evento;
    if (
      payload === null ||
      typeof payload !== 'object' ||
      !CLAVES_DEL_TRANSPORTISTA.some((clave) => clave in payload)
    ) {
      return evento;
    }
    const visible = Object.fromEntries(
      Object.entries(payload).filter(
        ([clave]) => !(CLAVES_DEL_TRANSPORTISTA as readonly string[]).includes(clave),
      ),
    );
    return { ...evento, payload: visible };
  });
}
