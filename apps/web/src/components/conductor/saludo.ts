import type { FaseViaje } from '../../lib/fase-viaje.js';

/**
 * Saludo que abre la pantalla de quien conduce (rediseño, frente 9;
 * `.specs/frente9-conductor/` salida 3). Cambia con la fase del viaje
 * destacado: por la hora del día antes de salir, «Buen camino» en ruta y una
 * frase de cierre al entregar. Funciones puras.
 */

const ZONA = 'America/Santiago';

/** El nombre de pila: lo primero de «Rosa Soto Díaz». Vacío si no hay nombre. */
export function nombreDePila(nombreCompleto: string): string {
  return nombreCompleto.trim().split(/\s+/)[0] ?? '';
}

function horaEnSantiago(ahora: Date): number {
  const hora = new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA,
    hour: 'numeric',
    hour12: false,
  }).format(ahora);
  const n = Number.parseInt(hora, 10);
  // `Intl` puede escribir la medianoche como «24».
  return Number.isFinite(n) ? n % 24 : 12;
}

function porLaHora(ahora: Date): string {
  const hora = horaEnSantiago(ahora);
  if (hora >= 5 && hora < 12) {
    return 'Buenos días';
  }
  if (hora >= 12 && hora < 20) {
    return 'Buenas tardes';
  }
  return 'Buenas noches';
}

/** `fase` null = sin viaje asignado. */
export function saludoConductor(
  fase: FaseViaje | null,
  nombreCompleto: string,
  ahora: Date,
): string {
  const nombre = nombreDePila(nombreCompleto);
  if (fase === 'entregado') {
    return nombre ? `Listo, ${nombre}. Una menos.` : 'Listo. Una menos.';
  }
  const base = fase === 'en_camino' ? 'Buen camino' : porLaHora(ahora);
  return nombre ? `${base}, ${nombre}` : base;
}
