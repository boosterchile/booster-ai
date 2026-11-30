/**
 * Textos y reglas de pantalla de la asignación en que el generador elige
 * (ADR-095 §2). Fuera de los hooks para que las pantallas que los simulan en
 * sus pruebas no tengan que simular también esto.
 */

/** Una carga en que el generador elige entre quienes postulan. */
export function esPostulacion(viaje: { forma_asignacion?: string }): boolean {
  return viaje.forma_asignacion === 'elijo_yo';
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
