/**
 * Clasificación de un bloqueo de GPS crítico reportado por el equipo
 * (IO 318 = 2).
 *
 * Regla (.specs/alerta-jamming-sin-ruido): vale alerta P0 y aviso al
 * cliente solo si a los 5 minutos el bloqueo no terminó ni bajó a
 * advertencia y el camión está en operación, o si iba con el motor
 * encendido y dejó de reportar. Todo lo demás queda por revisar: alerta
 * de advertencia, sin aviso.
 *
 * El IO 318 solo viaja en el registro cuyo evento es el 318 (al entrar a
 * crítico, al bajar a advertencia y al terminar); los puntos periódicos no
 * lo traen. Por eso «sigue bloqueado» es «no llegó el registro que lo
 * termina».
 *
 * Funciones puras; la espera y la lectura de puntos viven en
 * `procesar-bloqueo-gps.ts`.
 */

export type ClasificacionBloqueoGps =
  | 'bloqueo_confirmado'
  | 'sin_datos_posteriores'
  | 'por_revisar';

/** AVL 318 — GNSS Jamming (0 ok, 1 advertencia, 2 crítico). */
export const AVL_GNSS_JAMMING = 318;
/** Valor crítico del IO 318. */
export const JAMMING_CRITICO = 2;
/** Tiempo que el bloqueo debe seguir en crítico para confirmarse. */
export const VENTANA_BLOQUEO_MS = 300_000;
/** Distancia desde la posición del evento que cuenta como «en movimiento». */
export const DESPLAZAMIENTO_EN_OPERACION_M = 300;

/** Un punto de telemetría relativo al evento (offset en ms, positivo = después). */
export interface PuntoBloqueo {
  offsetMs: number;
  eventIoId: number;
  /** Valor del IO 318 si el punto lo trae. */
  io318: number | null;
  /** IO 239: true encendido, false apagado, null si el punto no lo trae. */
  ignicion: boolean | null;
  satelites: number;
  latitud: number;
  longitud: number;
}

/** Lo que trae el registro del evento crítico. */
export interface EventoBloqueo {
  ignicion: boolean | null;
  latitud: number;
  longitud: number;
}

function enVentana(puntos: readonly PuntoBloqueo[]): PuntoBloqueo[] {
  return puntos
    .filter((punto) => punto.offsetMs > 0 && punto.offsetMs <= VENTANA_BLOQUEO_MS)
    .sort((a, b) => a.offsetMs - b.offsetMs);
}

/**
 * Offset del primer registro que termina el bloqueo (318 = 0) o lo baja a
 * advertencia (318 = 1) dentro de la ventana; null si no llegó.
 */
export function terminoDelBloqueo(puntos: readonly PuntoBloqueo[]): number | null {
  const termino = enVentana(puntos).find(
    (punto) =>
      punto.eventIoId === AVL_GNSS_JAMMING && punto.io318 !== null && punto.io318 < JAMMING_CRITICO,
  );
  return termino ? termino.offsetMs : null;
}

/**
 * Ignición del último punto de la ventana que la trae; si ninguno la trae,
 * la del registro del evento.
 */
export function ignicionFinal(
  evento: EventoBloqueo,
  puntos: readonly PuntoBloqueo[],
): boolean | null {
  let ultima = evento.ignicion;
  for (const punto of enVentana(puntos)) {
    if (punto.ignicion !== null) {
      ultima = punto.ignicion;
    }
  }
  return ultima;
}

const RADIO_TIERRA_M = 6_371_000;

function distanciaM(
  a: { latitud: number; longitud: number },
  b: { latitud: number; longitud: number },
): number {
  const rad = (grados: number) => (grados * Math.PI) / 180;
  const dLat = rad(b.latitud - a.latitud);
  const dLon = rad(b.longitud - a.longitud);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitud)) * Math.cos(rad(b.latitud)) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Mayor distancia, en metros, entre la posición del evento y los puntos de
 * la ventana que tienen satélites. Sin satélites el equipo repite la
 * última posición conocida y no prueba nada. Si el evento llegó sin
 * posición (0,0), se mide desde el primer punto con satélites.
 */
export function desplazamientoMaximoM(
  evento: EventoBloqueo,
  puntos: readonly PuntoBloqueo[],
): number {
  const conPosicion = enVentana(puntos).filter((punto) => punto.satelites > 0);
  const eventoSinPosicion = evento.latitud === 0 && evento.longitud === 0;
  const origen = eventoSinPosicion ? conPosicion[0] : evento;
  if (!origen) {
    return 0;
  }
  let max = 0;
  for (const punto of conPosicion) {
    max = Math.max(max, distanciaM(origen, punto));
  }
  return max;
}

/**
 * Clasifica con los puntos disponibles. Devuelve null mientras convenga
 * esperar; con `esperaAgotada` siempre decide.
 *
 * Antes de agotar la espera solo se adelanta `por_revisar` cuando llegó el
 * registro que termina o baja el bloqueo: eso no cambia con más datos.
 */
export function clasificarBloqueoGps(opts: {
  evento: EventoBloqueo;
  posteriores: readonly PuntoBloqueo[];
  esperaAgotada: boolean;
}): ClasificacionBloqueoGps | null {
  if (terminoDelBloqueo(opts.posteriores) !== null) {
    return 'por_revisar';
  }
  if (!opts.esperaAgotada) {
    return null;
  }

  const huboPuntosDespues = opts.posteriores.some((punto) => punto.offsetMs > 0);
  if (!huboPuntosDespues) {
    // El equipo dejó de reportar. Con el motor apagado es lo normal; con
    // el motor encendido, o sin saberlo, una falla no esconde un bloqueo.
    return opts.evento.ignicion === false ? 'por_revisar' : 'sin_datos_posteriores';
  }

  const enOperacion =
    ignicionFinal(opts.evento, opts.posteriores) === true ||
    desplazamientoMaximoM(opts.evento, opts.posteriores) >= DESPLAZAMIENTO_EN_OPERACION_M;
  return enOperacion ? 'bloqueo_confirmado' : 'por_revisar';
}

/** True si la clasificación vale alerta P0 y aviso al cliente. */
export function avisaBloqueoAlCliente(clasificacion: ClasificacionBloqueoGps): boolean {
  return clasificacion !== 'por_revisar';
}
