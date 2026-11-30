/**
 * Evidencia de posición de una entrega (rediseño, frente 3).
 *
 * Al confirmar la entrega se compara la última posición conocida del camión
 * con el destino del viaje. Solo `en_destino` es evidencia: en cualquier otro
 * caso la entrega queda «sin evidencia de posición» y el certificado lo dice.
 *
 * Funciones puras, sin I/O. Quien llama trae la posición (Teltonika o teléfono
 * del conductor, `posicion-en-vivo.ts`) y el destino geocodificado del viaje.
 * La entrega nunca se bloquea por esto: un dato faltante es mejor que una
 * operación congelada, y lo que falta queda declarado.
 */

import { haversineKm } from './calcular-cobertura-telemetria.js';
import { esCoordenadaGpsValida } from './coordenada-gps.js';

export const ESTADOS_EVIDENCIA_ENTREGA = [
  'en_destino',
  'lejos',
  'sin_posicion',
  'sin_destino',
] as const;

export type EstadoEvidenciaEntrega = (typeof ESTADOS_EVIDENCIA_ENTREGA)[number];

export type FuentePosicionEntrega = 'teltonika' | 'movil';

/** Velocidad bajo la cual el camión se considera detenido (km/h). */
export const VELOCIDAD_DETENIDO_KMH = 5;

export interface PosicionConocida {
  lat: number;
  lng: number;
  /** Instante en que el equipo midió la posición. */
  timestamp: Date;
  fuente: FuentePosicionEntrega;
  speedKmh: number | null;
}

export interface EvidenciaEntrega {
  estado: EstadoEvidenciaEntrega;
  /** Metros entre la posición y el destino. Null si falta alguno de los dos. */
  distanciaM: number | null;
  /** La posición usada, cuando existe y es vigente. */
  posicion: { lat: number; lng: number } | null;
  fuente: FuentePosicionEntrega | null;
}

export function evaluarEvidenciaEntrega(input: {
  posicion: PosicionConocida | null;
  destino: { lat: number; lng: number } | null;
  radioM: number;
  ahora: Date;
  /** Antigüedad máxima de la posición para que valga como evidencia. */
  vigenciaMs: number;
}): EvidenciaEntrega {
  const { posicion, destino, radioM, ahora, vigenciaMs } = input;

  const vigente =
    posicion !== null &&
    esCoordenadaGpsValida(posicion.lat, posicion.lng) &&
    ahora.getTime() - posicion.timestamp.getTime() <= vigenciaMs;
  if (!posicion || !vigente) {
    return { estado: 'sin_posicion', distanciaM: null, posicion: null, fuente: null };
  }

  const punto = { lat: posicion.lat, lng: posicion.lng };
  if (!destino || !esCoordenadaGpsValida(destino.lat, destino.lng)) {
    return { estado: 'sin_destino', distanciaM: null, posicion: punto, fuente: posicion.fuente };
  }

  const distanciaM = Math.round(
    haversineKm(destino.lat, destino.lng, posicion.lat, posicion.lng) * 1000,
  );
  return {
    estado: distanciaM <= radioM ? 'en_destino' : 'lejos',
    distanciaM,
    posicion: punto,
    fuente: posicion.fuente,
  };
}

/** Solo una entrega confirmada en el destino tiene evidencia de posición. */
export function tieneEvidenciaDePosicion(estado: EstadoEvidenciaEntrega | null): boolean {
  return estado === 'en_destino';
}

/**
 * Detenido = velocidad bajo el umbral. Un equipo que no informa velocidad
 * (null) no impide confirmar: la geocerca ya dijo que llegó.
 */
export function esCamionDetenido(posicion: PosicionConocida | null): boolean {
  if (!posicion) {
    return false;
  }
  return posicion.speedKmh === null || posicion.speedKmh < VELOCIDAD_DETENIDO_KMH;
}
