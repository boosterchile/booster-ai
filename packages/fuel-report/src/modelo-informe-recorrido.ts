import type { Croquis } from './modelo-informe-desviacion.js';
import { fechaCorta, fechaLarga, horaChile, numero } from './modelo-informe-periodo.js';
import {
  type LapsoSinDatos,
  MIN_DETENCION_MS,
  type PuntoRecorrido,
  RADIO_DETENCION_M,
  SIN_DATOS_MS,
  type TramoRecorrido,
  UNION_DETENCIONES_M,
  distanciaM,
  tramosRecorrido,
} from './tramos-recorrido.js';

/**
 * El modelo del informe de recorrido de un camión en un rango de fechas
 * (`.specs/informe-recorrido-descargable`): cada texto del PDF ya resuelto.
 * Puro: recibe los puntos y las dos cifras que muestra la pantalla «Recorrido».
 */

const MINUTO_MS = 60_000;
const INTERVALO_MS = 15 * MINUTO_MS;
/**
 * La tabla por intervalo va solo en períodos de hasta 2 días (D2). La hora de
 * más cubre los dos días calendario en que Chile atrasa el reloj.
 */
export const MAX_PERIODO_INTERVALOS_MS = (2 * 24 + 1) * 60 * MINUTO_MS;
/** Un intervalo cuenta como movimiento desde esta velocidad y este recorrido. */
const VELOCIDAD_MOVIMIENTO_KMH = 5;
const RECORRIDO_MOVIMIENTO_KM = 0.2;
const MAX_PUNTOS_CROQUIS = 400;
const SIN_REPORTES = 'El equipo del camión no reportó en este período.';

export interface EntradaInformeRecorrido {
  patente: string;
  empresa: string;
  desde: Date;
  hasta: Date;
  emitidoEn: Date;
  /** Los puntos del camión en el rango, ordenados por hora. */
  puntos: readonly PuntoRecorrido[];
  /** Kilómetros del rango, la cifra de la pantalla «Recorrido». */
  distanciaKm: number;
  /** Minutos en movimiento del rango, la cifra de la pantalla «Recorrido». */
  movimientoMin: number;
}

export interface FilaTramo {
  horas: string;
  estado: string;
  duracion: string;
  distancia: string;
  velocidad: string;
  /** Coordenadas de la detención, o un guion en un tramo en movimiento. */
  lugar: string;
  enlace: string | null;
  esDetencion: boolean;
}

export interface FilaIntervalo {
  horas: string;
  estado: string;
  velocidad: string;
  lugar: string;
  enlace: string | null;
}

export interface ModeloInformeRecorrido {
  titulo: string;
  encabezado: { rotulo: string; valor: string }[];
  /** La frase que reemplaza al informe cuando no hay ningún punto. */
  sinReportes: string | null;
  cifras: { rotulo: string; valor: string }[];
  croquis: Croquis | null;
  notaCroquis: string;
  tramos: FilaTramo[];
  /** `null` si el período pasa de 2 días o no hay puntos. */
  intervalos: FilaIntervalo[] | null;
  notaIntervalos: string;
  sinDatos: string[];
  notas: string[];
  pie: string;
}

export function enlaceMapa(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

function coordenadas(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function duracion(ms: number): string {
  const minutos = Math.round(ms / MINUTO_MS);
  if (minutos < 60) {
    return `${minutos} min`;
  }
  return `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, '0')} min`;
}

function filasTramos(tramos: readonly TramoRecorrido[], momento: (ms: number) => string) {
  return tramos.map((t): FilaTramo => {
    const horas = `${momento(t.desdeMs)} a ${momento(t.hastaMs)}`;
    if (t.tipo === 'detenido') {
      return {
        horas,
        estado: `Detenido ${t.numero}`,
        duracion: duracion(t.hastaMs - t.desdeMs),
        distancia: '—',
        velocidad: '—',
        lugar: coordenadas(t.lat, t.lng),
        enlace: enlaceMapa(t.lat, t.lng),
        esDetencion: true,
      };
    }
    return {
      horas,
      estado: 'En movimiento',
      duracion: duracion(t.hastaMs - t.desdeMs),
      distancia: `${numero(t.km, 1)} km`,
      velocidad: t.velocidadMaxKmh == null ? '—' : `${numero(t.velocidadMaxKmh)} km/h`,
      lugar: '—',
      enlace: null,
      esDetencion: false,
    };
  });
}

function croquisDe(
  puntos: readonly PuntoRecorrido[],
  tramos: readonly TramoRecorrido[],
): Croquis | null {
  if (puntos.length < 2) {
    return null;
  }
  let latMin = Number.POSITIVE_INFINITY;
  let latMax = Number.NEGATIVE_INFINITY;
  let lngMin = Number.POSITIVE_INFINITY;
  let lngMax = Number.NEGATIVE_INFINITY;
  for (const p of puntos) {
    latMin = Math.min(latMin, p.lat);
    latMax = Math.max(latMax, p.lat);
    lngMin = Math.min(lngMin, p.lng);
    lngMax = Math.max(lngMax, p.lng);
  }
  const kmPorGradoLng = distanciaM((latMin + latMax) / 2, 0, (latMin + latMax) / 2, 1) / 1000;
  const kmPorGradoLat = distanciaM(0, 0, 1, 0) / 1000;
  const x = (lng: number) => (lng - lngMin) * kmPorGradoLng;
  const y = (lat: number) => (lat - latMin) * kmPorGradoLat;
  const paso = Math.max(1, Math.ceil(puntos.length / MAX_PUNTOS_CROQUIS));
  const recorrido: [number, number][] = [];
  puntos.forEach((p, i) => {
    if (i % paso === 0 || i === puntos.length - 1) {
      recorrido.push([x(p.lng), y(p.lat)]);
    }
  });
  const detenciones: Croquis['detenciones'] = [];
  for (const t of tramos) {
    if (t.tipo === 'detenido') {
      detenciones.push({ numero: t.numero, x: x(t.lng), y: y(t.lat), esDesviacion: false });
    }
  }
  return { recorrido, detenciones, anchoKm: x(lngMax), altoKm: y(latMax) };
}

interface Intervalo {
  desdeMs: number;
  estado: 'movimiento' | 'detenido' | 'sin_datos';
  velocidadMaxKmh: number | null;
  lat: number | null;
  lng: number | null;
}

/**
 * Un intervalo de 15 minutos por fila, alineado al reloj. Un intervalo sin
 * puntos es «detenido» si el camión está en el mismo lugar antes y después, o
 * si queda en un borde del período a 30 minutos o menos del reporte más
 * cercano; si no, «sin datos».
 */
function intervalosDe(
  puntos: readonly PuntoRecorrido[],
  desdeMs: number,
  hastaMs: number,
): Intervalo[] {
  const salida: Intervalo[] = [];
  const primerPunto = puntos[0];
  const ultimoPunto = puntos[puntos.length - 1];
  const inicioCubierto = primerPunto != null && primerPunto.tMs - desdeMs <= SIN_DATOS_MS;
  const finalCubierto = ultimoPunto != null && hastaMs - ultimoPunto.tMs <= SIN_DATOS_MS;
  let i = 0;
  for (
    let inicio = Math.floor(desdeMs / INTERVALO_MS) * INTERVALO_MS;
    inicio < hastaMs;
    inicio += INTERVALO_MS
  ) {
    const fin = inicio + INTERVALO_MS;
    while (i < puntos.length && (puntos[i] as PuntoRecorrido).tMs < inicio) {
      i++;
    }
    const previo = puntos[i - 1];
    let j = i;
    while (j < puntos.length && (puntos[j] as PuntoRecorrido).tMs < fin) {
      j++;
    }
    const dentro = puntos.slice(i, j);
    const primero = dentro[0];
    if (primero) {
      const cadena = previo ? [previo, ...dentro] : dentro;
      let metros = 0;
      let velocidadMaxKmh: number | null = null;
      cadena.forEach((p, k) => {
        const anterior = cadena[k - 1];
        if (anterior) {
          metros += distanciaM(anterior.lat, anterior.lng, p.lat, p.lng);
        }
      });
      for (const p of dentro) {
        if (p.speedKmh != null && (velocidadMaxKmh == null || p.speedKmh > velocidadMaxKmh)) {
          velocidadMaxKmh = p.speedKmh;
        }
      }
      // Sin velocidad decide el recorrido; sin punto previo, la velocidad.
      const recorre = metros / 1000 >= RECORRIDO_MOVIMIENTO_KM;
      const seMueve =
        velocidadMaxKmh == null
          ? recorre
          : velocidadMaxKmh >= VELOCIDAD_MOVIMIENTO_KMH && (recorre || cadena.length < 2);
      salida.push({
        desdeMs: inicio,
        estado: seMueve ? 'movimiento' : 'detenido',
        velocidadMaxKmh,
        lat: primero.lat,
        lng: primero.lng,
      });
      continue;
    }
    const siguiente = puntos[j];
    let lugar: PuntoRecorrido | undefined;
    if (previo && siguiente) {
      const quieto =
        distanciaM(previo.lat, previo.lng, siguiente.lat, siguiente.lng) <= RADIO_DETENCION_M;
      lugar = quieto ? previo : undefined;
    } else if (previo) {
      lugar = finalCubierto ? previo : undefined;
    } else if (siguiente) {
      lugar = inicioCubierto ? siguiente : undefined;
    }
    salida.push(
      lugar
        ? {
            desdeMs: inicio,
            estado: 'detenido',
            velocidadMaxKmh: null,
            lat: lugar.lat,
            lng: lugar.lng,
          }
        : { desdeMs: inicio, estado: 'sin_datos', velocidadMaxKmh: null, lat: null, lng: null },
    );
  }
  return salida;
}

/** Junta los intervalos seguidos sin movimiento en el mismo lugar, y los seguidos sin datos. */
function filasIntervalos(
  intervalos: readonly Intervalo[],
  momento: (ms: number) => string,
  rango: { desdeMs: number; hastaMs: number },
): FilaIntervalo[] {
  const grupos: { primero: Intervalo; ultimo: Intervalo; velocidadMaxKmh: number | null }[] = [];
  for (const it of intervalos) {
    const grupo = grupos[grupos.length - 1];
    const a = grupo?.primero;
    const mismoLugar =
      a?.lat != null &&
      a.lng != null &&
      it.lat != null &&
      it.lng != null &&
      distanciaM(a.lat, a.lng, it.lat, it.lng) <= RADIO_DETENCION_M;
    if (
      grupo &&
      a &&
      a.estado === it.estado &&
      (it.estado === 'sin_datos' || (it.estado === 'detenido' && mismoLugar))
    ) {
      grupo.ultimo = it;
      if (
        it.velocidadMaxKmh != null &&
        (grupo.velocidadMaxKmh == null || it.velocidadMaxKmh > grupo.velocidadMaxKmh)
      ) {
        grupo.velocidadMaxKmh = it.velocidadMaxKmh;
      }
    } else {
      grupos.push({ primero: it, ultimo: it, velocidadMaxKmh: it.velocidadMaxKmh });
    }
  }
  return grupos.map(({ primero, ultimo, velocidadMaxKmh }): FilaIntervalo => {
    // Las horas de la fila no salen del período pedido.
    const inicio = Math.max(primero.desdeMs, rango.desdeMs);
    const horas =
      primero === ultimo
        ? momento(inicio)
        : `${momento(inicio)} a ${momento(Math.min(ultimo.desdeMs + INTERVALO_MS, rango.hastaMs))}`;
    const estado =
      primero.estado === 'movimiento'
        ? 'En movimiento'
        : primero.estado === 'detenido'
          ? 'Detenido'
          : 'Sin datos';
    const conLugar = primero.lat != null && primero.lng != null;
    return {
      horas,
      estado,
      velocidad: velocidadMaxKmh == null ? '—' : `${numero(velocidadMaxKmh)} km/h`,
      lugar: conLugar ? coordenadas(primero.lat as number, primero.lng as number) : '—',
      enlace: conLugar ? enlaceMapa(primero.lat as number, primero.lng as number) : null,
    };
  });
}

function notas(): string[] {
  const minutos = MIN_DETENCION_MS / MINUTO_MS;
  return [
    'Las horas son de Chile continental.',
    `Una detención es una permanencia de ${minutos} minutos o más dentro de un radio de ${RADIO_DETENCION_M} m. Dos detenciones a menos de ${UNION_DETENCIONES_M} m, con una maniobra corta entre ellas, cuentan como una.`,
    'Los kilómetros recorridos son la suma de las distancias entre las posiciones que envió el equipo del camión: la misma cifra de la pantalla «Recorrido». Incluye las pequeñas variaciones de posición con el camión detenido, por eso puede superar la suma de los tramos en movimiento.',
    `Detenido, el equipo del camión reporta con menos frecuencia. Un lapso sin datos es un período de más de ${SIN_DATOS_MS / MINUTO_MS} minutos sin reportes tras el cual el camión apareció en otro lugar, o en el que no hubo más reportes.`,
    'Cada coordenada abre el lugar en el mapa.',
  ];
}

export function modeloInformeRecorrido(entrada: EntradaInformeRecorrido): ModeloInformeRecorrido {
  const desdeMs = entrada.desde.getTime();
  // Un rango que llega al futuro se informa hasta la emisión.
  const hastaMs = Math.min(entrada.hasta.getTime(), entrada.emitidoEn.getTime());
  const variosDias = fechaLarga(desdeMs) !== fechaLarga(Math.max(desdeMs, hastaMs - 1));
  const momento = (ms: number) =>
    variosDias ? `${fechaCorta(ms)} ${horaChile(ms)}` : horaChile(ms);
  const instante = (ms: number) => `${fechaLarga(ms)}, ${horaChile(ms)}`;
  const puntos = entrada.puntos;

  const base = {
    titulo: `Informe de recorrido · ${entrada.patente}`,
    encabezado: [
      { rotulo: 'Camión', valor: entrada.patente },
      { rotulo: 'Empresa', valor: entrada.empresa },
      { rotulo: 'Período', valor: `${instante(desdeMs)} a ${instante(entrada.hasta.getTime())}` },
      { rotulo: 'Emitido', valor: instante(entrada.emitidoEn.getTime()) },
    ],
    notas: notas(),
    pie: `${entrada.patente} · Informe de recorrido · Booster`,
  };
  const ultimo = puntos[puntos.length - 1];
  if (!ultimo) {
    return {
      ...base,
      sinReportes: SIN_REPORTES,
      cifras: [],
      croquis: null,
      notaCroquis: '',
      tramos: [],
      intervalos: null,
      notaIntervalos: '',
      sinDatos: [],
    };
  }

  const { tramos, sinDatos } = tramosRecorrido(puntos, { desdeMs, hastaMs });
  const detenidos = tramos.filter((t) => t.tipo === 'detenido');
  const movimientos = tramos.filter((t) => t.tipo === 'movimiento');
  const primerMovimiento = movimientos[0];
  const ultimoMovimiento = movimientos[movimientos.length - 1];
  let velocidadMax: number | null = null;
  for (const p of puntos) {
    if (p.speedKmh != null && (velocidadMax == null || p.speedKmh > velocidadMax)) {
      velocidadMax = p.speedKmh;
    }
  }
  const conIntervalos = entrada.hasta.getTime() - desdeMs <= MAX_PERIODO_INTERVALOS_MS;

  return {
    ...base,
    sinReportes: null,
    cifras: [
      { rotulo: 'Kilómetros recorridos', valor: `${numero(entrada.distanciaKm, 1)} km` },
      { rotulo: 'En movimiento', valor: duracion(entrada.movimientoMin * MINUTO_MS) },
      {
        rotulo: 'Detenido',
        valor: duracion(detenidos.reduce((suma, t) => suma + t.hastaMs - t.desdeMs, 0)),
      },
      { rotulo: 'Detenciones', valor: numero(detenidos.length) },
      {
        rotulo: 'Velocidad máxima',
        valor: velocidadMax == null ? 'Sin dato' : `${numero(velocidadMax)} km/h`,
      },
      {
        rotulo: 'Primer movimiento',
        valor: primerMovimiento ? momento(primerMovimiento.desdeMs) : 'Sin movimiento',
      },
      {
        rotulo: 'Último movimiento',
        valor: ultimoMovimiento ? momento(ultimoMovimiento.hastaMs) : 'Sin movimiento',
      },
      { rotulo: 'Último reporte', valor: momento(ultimo.tMs) },
    ],
    croquis: croquisDe(puntos, tramos),
    notaCroquis:
      'Croquis a escala del recorrido. Cada círculo numerado es una detención de la tabla de tramos.',
    tramos: filasTramos(tramos, momento),
    intervalos: conIntervalos
      ? filasIntervalos(intervalosDe(puntos, desdeMs, hastaMs), momento, { desdeMs, hastaMs })
      : null,
    notaIntervalos: conIntervalos
      ? 'Una fila cada 15 minutos, con la primera posición del intervalo. Los intervalos seguidos en que el camión no se movió, o en que no hubo datos, van en una sola fila.'
      : 'La ubicación cada 15 minutos se incluye en los informes de hasta 2 días.',
    sinDatos: sinDatos.map(
      (s: LapsoSinDatos) =>
        `${momento(s.desdeMs)} a ${momento(s.hastaMs)} (${duracion(s.hastaMs - s.desdeMs)})`,
    ),
  };
}
