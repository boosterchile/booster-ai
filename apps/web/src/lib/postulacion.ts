/**
 * Textos y reglas de pantalla de la asignación en que el generador elige
 * (ADR-095 §2). Fuera de los hooks para que las pantallas que los simulan en
 * sus pruebas no tengan que simular también esto.
 */

/** Una carga en que el generador elige entre quienes postulan. */
export function esPostulacion(viaje: { forma_asignacion?: string }): boolean {
  return viaje.forma_asignacion === 'elijo_yo' || viaje.forma_asignacion === 'pido_ofertas';
}

/** «Pido ofertas» (ADR-095 §3): el transportista postula con su precio. */
export function pideOfertas(viaje: { forma_asignacion?: string }): boolean {
  return viaje.forma_asignacion === 'pido_ofertas';
}

export type PrecioNetoLeido = { ok: true; valor: number } | { ok: false; mensaje: string };

/**
 * Lee lo que el transportista escribió en «Lo que quieres recibir». Acepta
 * puntos de miles y el signo peso. El tope es el máximo del generador ya
 * convertido a lo que recibe el transportista; `null` = sin tope.
 */
export function leerPrecioNeto(texto: string, topeClp: number | null | undefined): PrecioNetoLeido {
  const limpio = texto.replace(/[$.\s]/g, '');
  if (limpio === '') {
    return { ok: false, mensaje: 'Escribe cuánto quieres recibir por este viaje.' };
  }
  if (!/^\d+$/.test(limpio)) {
    return { ok: false, mensaje: 'Escribe el monto en pesos, sin decimales.' };
  }
  const valor = Number.parseInt(limpio, 10);
  if (valor <= 0) {
    return { ok: false, mensaje: 'El monto debe ser mayor que 0.' };
  }
  if (topeClp != null && valor > topeClp) {
    return {
      ok: false,
      mensaje: `El máximo que puedes pedir en esta carga es $ ${topeClp.toLocaleString('es-CL')}.`,
    };
  }
  return { ok: true, valor };
}

/** «martes 2 de diciembre, 15:00», en hora de Santiago. */
export function plazoEnPalabras(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) {
    return null;
  }
  return fecha.toLocaleString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Santiago',
  });
}
