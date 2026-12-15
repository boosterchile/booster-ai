/**
 * Parte los puntos de un camión en tramos: detenido o en movimiento
 * (`.specs/informe-recorrido-descargable`, D3). Puro.
 */

export interface PuntoRecorrido {
  /** Hora del punto, en epoch ms. */
  tMs: number;
  lat: number;
  lng: number;
  /** Velocidad GPS en km/h. `null` si el punto no la trae. */
  speedKmh: number | null;
}

const MINUTO_MS = 60_000;
/** Una detención es quedarse dentro de este radio, medido desde su primer punto. */
export const RADIO_DETENCION_M = 150;
export const MIN_DETENCION_MS = 5 * MINUTO_MS;
/** Dos detenciones a menos de esto, con menos de esto recorrido entre ellas, son una. */
export const UNION_DETENCIONES_M = 500;
/** Un salto mayor entre dos puntos en lugares distintos es un lapso sin datos. */
export const SIN_DATOS_MS = 30 * MINUTO_MS;

export interface TramoDetenido {
  tipo: 'detenido';
  /** Número de la detención en el período, desde 1. */
  numero: number;
  desdeMs: number;
  hastaMs: number;
  /** Centro de los puntos de la detención. */
  lat: number;
  lng: number;
}

export interface TramoMovimiento {
  tipo: 'movimiento';
  desdeMs: number;
  hastaMs: number;
  km: number;
  velocidadMaxKmh: number | null;
}

export type TramoRecorrido = TramoDetenido | TramoMovimiento;

export interface LapsoSinDatos {
  desdeMs: number;
  hastaMs: number;
}

export interface TramosRecorrido {
  tramos: TramoRecorrido[];
  sinDatos: LapsoSinDatos[];
}

/** Distancia entre dos coordenadas, en metros (haversine). */
export function distanciaM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function entre(a: PuntoRecorrido, b: PuntoRecorrido): number {
  return distanciaM(a.lat, a.lng, b.lat, b.lng);
}

/** Metros recorridos por los puntos `desde`…`hasta`, los dos incluidos. */
function recorridoM(puntos: readonly PuntoRecorrido[], desde: number, hasta: number): number {
  let m = 0;
  for (let k = desde; k < hasta; k++) {
    m += entre(puntos[k] as PuntoRecorrido, puntos[k + 1] as PuntoRecorrido);
  }
  return m;
}

/**
 * Corta la serie donde el equipo dejó de reportar y el camión apareció en otro
 * lugar. Un salto largo con el camión en el mismo sitio no corta: detenido, el
 * equipo reporta una vez por hora.
 */
function bloques(puntos: readonly PuntoRecorrido[]): PuntoRecorrido[][] {
  const salida: PuntoRecorrido[][] = [];
  let actual: PuntoRecorrido[] = [];
  for (const p of puntos) {
    const previo = actual[actual.length - 1];
    if (previo && p.tMs - previo.tMs > SIN_DATOS_MS && entre(previo, p) > RADIO_DETENCION_M) {
      salida.push(actual);
      actual = [];
    }
    actual.push(p);
  }
  if (actual.length > 0) {
    salida.push(actual);
  }
  return salida;
}

/** Índices `[primero, último]` de cada detención de un bloque, ya unidas las vecinas. */
function detenciones(puntos: readonly PuntoRecorrido[]): [number, number][] {
  const halladas: [number, number][] = [];
  let i = 0;
  while (i < puntos.length) {
    const ancla = puntos[i] as PuntoRecorrido;
    let j = i;
    while (
      j + 1 < puntos.length &&
      entre(ancla, puntos[j + 1] as PuntoRecorrido) <= RADIO_DETENCION_M
    ) {
      j++;
    }
    if ((puntos[j] as PuntoRecorrido).tMs - ancla.tMs >= MIN_DETENCION_MS) {
      halladas.push([i, j]);
      i = j + 1;
    } else {
      i++;
    }
  }
  const unidas: [number, number][] = [];
  for (const d of halladas) {
    const anterior = unidas[unidas.length - 1];
    if (
      anterior &&
      recorridoM(puntos, anterior[1], d[0]) < UNION_DETENCIONES_M &&
      entre(puntos[anterior[0]] as PuntoRecorrido, puntos[d[0]] as PuntoRecorrido) <
        UNION_DETENCIONES_M
    ) {
      anterior[1] = d[1];
    } else {
      unidas.push([d[0], d[1]]);
    }
  }
  return unidas;
}

function movimiento(
  puntos: readonly PuntoRecorrido[],
  desde: number,
  hasta: number,
): TramoMovimiento {
  let velocidadMaxKmh: number | null = null;
  for (let k = desde; k <= hasta; k++) {
    const v = (puntos[k] as PuntoRecorrido).speedKmh;
    if (v != null && (velocidadMaxKmh == null || v > velocidadMaxKmh)) {
      velocidadMaxKmh = v;
    }
  }
  return {
    tipo: 'movimiento',
    desdeMs: (puntos[desde] as PuntoRecorrido).tMs,
    hastaMs: (puntos[hasta] as PuntoRecorrido).tMs,
    km: recorridoM(puntos, desde, hasta) / 1000,
    velocidadMaxKmh,
  };
}

/**
 * Los tramos del período, en orden, y los lapsos sin datos. `puntos` son de un
 * camión y vienen ordenados por `tMs`. Con `rango`, el tiempo entre su inicio
 * y el primer punto, y entre el último punto y su fin, cuenta como lapso sin
 * datos si pasa de `SIN_DATOS_MS`.
 */
export function tramosRecorrido(
  puntos: readonly PuntoRecorrido[],
  rango?: { desdeMs: number; hastaMs: number },
): TramosRecorrido {
  const tramos: TramoRecorrido[] = [];
  const sinDatos: LapsoSinDatos[] = [];
  const primero = puntos[0];
  const ultimo = puntos[puntos.length - 1];
  if (!primero || !ultimo) {
    if (rango && rango.hastaMs - rango.desdeMs > SIN_DATOS_MS) {
      sinDatos.push({ desdeMs: rango.desdeMs, hastaMs: rango.hastaMs });
    }
    return { tramos, sinDatos };
  }
  if (rango && primero.tMs - rango.desdeMs > SIN_DATOS_MS) {
    sinDatos.push({ desdeMs: rango.desdeMs, hastaMs: primero.tMs });
  }

  let numero = 0;
  let finAnterior: number | null = null;
  for (const bloque of bloques(puntos)) {
    const inicio = (bloque[0] as PuntoRecorrido).tMs;
    if (finAnterior != null) {
      sinDatos.push({ desdeMs: finAnterior, hastaMs: inicio });
    }
    finAnterior = (bloque[bloque.length - 1] as PuntoRecorrido).tMs;

    let cursor = 0;
    for (const [a, b] of detenciones(bloque)) {
      if (a > cursor) {
        tramos.push(movimiento(bloque, cursor, a));
      }
      const dentro = bloque.slice(a, b + 1);
      numero++;
      tramos.push({
        tipo: 'detenido',
        numero,
        desdeMs: (bloque[a] as PuntoRecorrido).tMs,
        hastaMs: (bloque[b] as PuntoRecorrido).tMs,
        lat: dentro.reduce((suma, p) => suma + p.lat, 0) / dentro.length,
        lng: dentro.reduce((suma, p) => suma + p.lng, 0) / dentro.length,
      });
      cursor = b;
    }
    if (cursor < bloque.length - 1) {
      tramos.push(movimiento(bloque, cursor, bloque.length - 1));
    }
  }

  if (rango && rango.hastaMs - ultimo.tMs > SIN_DATOS_MS) {
    sinDatos.push({ desdeMs: ultimo.tMs, hastaMs: rango.hastaMs });
  }
  return { tramos, sinDatos };
}
