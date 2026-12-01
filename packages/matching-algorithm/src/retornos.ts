/**
 * Retornos vacíos y kilómetros vacíos evitados del mes
 * (`.specs/retornos-vacios/spec.md`, aceptada por el PO el 2026-12-01).
 *
 * La unidad es el viaje entregado con camión conocido. Su retorno es el tramo
 * del destino de vuelta al origen, y queda «con carga», «vacío» o «por
 * resolver» según el viaje siguiente del mismo camión.
 *
 * Es una estimación: geometría entre los puntos de los viajes registrados, no
 * una medición de por dónde anduvo el camión. Función pura: sin base de datos
 * y sin reloj propio (el instante actual llega por parámetro).
 *
 * No cambia `factor_matching_aplicado` ni el certificado (ADR-021 §6.4), que
 * usan su propia ventana.
 */

/** R1: cuánto después de la entrega puede retirar el viaje siguiente. */
export const VENTANA_RETORNO_HORAS = 48;

/** R2: desde qué fracción cubierta el retorno cuenta como «con carga». */
export const UMBRAL_RETORNO_CON_CARGA = 0.5;

/** Línea recta → distancia por carretera, el mismo factor del certificado. */
export const FACTOR_VIAL_RETORNO = 1.3;

/** Bajo este tramo el viaje siguiente parte «en el destino» y cubre todo. */
const PROXIMIDAD_COBERTURA_TOTAL = 0.1;

/** Un retorno más corto que esto no tiene largo que repartir. */
const LARGO_MINIMO_KM = 0.001;

const RADIO_TIERRA_KM = 6371;
const HORA_EN_MS = 3_600_000;

export interface PuntoGeo {
  lat: number;
  lng: number;
}

export interface ViajeParaRetorno {
  viajeId: string;
  vehiculoId: string;
  /**
   * Puntos ya resueltos por quien llama: las coordenadas del viaje o, si
   * faltan, el centro de la región. `null` cuando no se conoce ninguno.
   */
  origen: PuntoGeo | null;
  destino: PuntoGeo | null;
  /** Cuándo el camión retira la carga. */
  retiradoEn: Date;
  /** `null` si el viaje todavía no se entrega: solo sirve como viaje siguiente. */
  entregadoEn: Date | null;
  /** El viaje llegó por Booster Spot (`viajes.origen_alta = 'marketplace'`). */
  esBoosterSpot: boolean;
}

export type EstadoRetorno = 'con_carga' | 'vacio' | 'por_resolver' | 'sin_ubicacion';

export interface RetornoDeViaje {
  viajeId: string;
  vehiculoId: string;
  estado: EstadoRetorno;
  /** Largo del retorno en km; 0 si no se pudo ubicar. */
  largoKm: number;
  /** Fracción del retorno cubierta por el viaje siguiente, entre 0 y 1. */
  fraccion: number;
  viajeSiguienteId: string | null;
  siguienteEsBoosterSpot: boolean;
}

export interface OpcionesRetornos {
  /** Mes a resumir, `AAAA-MM` en hora de Santiago. Por defecto, el de `ahora`. */
  mes?: string;
  ventanaHoras?: number;
  umbralConCarga?: number;
}

export interface ResumenRetornos {
  mes: string;
  /** Viajes entregados en el mes, incluidos los que no se pudieron ubicar. */
  viajesEntregados: number;
  /** Entregados que no entran en las cifras por falta de ubicación. */
  sinUbicacion: number;
  retornos: { conCarga: number; vacios: number; porResolver: number };
  /** Kilómetros, redondeados al entero. */
  kmVacios: number;
  kmEvitados: number;
  kmEvitadosSpot: number;
  ventanaHoras: number;
  detalle: RetornoDeViaje[];
}

const FORMATO_MES_SANTIAGO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
});

/** Mes `AAAA-MM` de un instante, en hora de Santiago. */
export function mesEnSantiago(instante: Date): string {
  const partes = FORMATO_MES_SANTIAGO.formatToParts(instante);
  const anio = partes.find((p) => p.type === 'year')?.value ?? '';
  const mes = partes.find((p) => p.type === 'month')?.value ?? '';
  return `${anio}-${mes}`;
}

/** Distancia en línea recta entre dos puntos, en km. */
function lineaRectaKm(a: PuntoGeo, b: PuntoGeo): number {
  const rad = (grados: number) => (grados * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return RADIO_TIERRA_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Fracción del retorno que cubre un viaje siguiente que parte a `tramoKm` del
 * destino. Es la regla de `calcularFactorMatchingGeo`: todo si parte a menos
 * del 10 % del largo, nada si parte tan lejos como el origen, y proporcional
 * en medio, con dos decimales.
 */
function fraccionCubierta(largoKm: number, tramoKm: number): number {
  if (tramoKm <= PROXIMIDAD_COBERTURA_TOTAL * largoKm) {
    return 1;
  }
  if (tramoKm >= largoKm) {
    return 0;
  }
  return Math.round((1 - tramoKm / largoKm) * 100) / 100;
}

function retornoDe(
  viaje: ViajeParaRetorno,
  entregadoEn: Date,
  delCamion: readonly ViajeParaRetorno[],
  ahora: Date,
  ventanaMs: number,
  umbralConCarga: number,
): RetornoDeViaje {
  const cierre = entregadoEn.getTime() + ventanaMs;
  // El viaje siguiente es el primero que el camión retira tras la entrega,
  // dentro de la ventana. `delCamion` viene ordenado por retiro.
  const siguiente =
    delCamion.find(
      (otro) =>
        otro.viajeId !== viaje.viajeId &&
        otro.retiradoEn.getTime() > entregadoEn.getTime() &&
        otro.retiradoEn.getTime() <= cierre,
    ) ?? null;

  const base = {
    viajeId: viaje.viajeId,
    vehiculoId: viaje.vehiculoId,
    viajeSiguienteId: siguiente?.viajeId ?? null,
    siguienteEsBoosterSpot: siguiente?.esBoosterSpot ?? false,
  };
  const sinUbicacion: RetornoDeViaje = {
    ...base,
    estado: 'sin_ubicacion',
    largoKm: 0,
    fraccion: 0,
  };

  if (!viaje.origen || !viaje.destino) {
    return sinUbicacion;
  }
  const largoKm = lineaRectaKm(viaje.destino, viaje.origen) * FACTOR_VIAL_RETORNO;
  if (largoKm <= LARGO_MINIMO_KM) {
    return sinUbicacion;
  }

  if (!siguiente) {
    const abierta = ahora.getTime() < cierre;
    return { ...base, estado: abierta ? 'por_resolver' : 'vacio', largoKm, fraccion: 0 };
  }
  if (!siguiente.origen) {
    return sinUbicacion;
  }
  const tramoKm = lineaRectaKm(viaje.destino, siguiente.origen) * FACTOR_VIAL_RETORNO;
  const fraccion = fraccionCubierta(largoKm, tramoKm);
  return {
    ...base,
    estado: fraccion >= umbralConCarga ? 'con_carga' : 'vacio',
    largoKm,
    fraccion,
  };
}

/**
 * Resume los retornos de los viajes entregados en un mes.
 *
 * `viajes` trae los entregados del mes y, además, los viajes posteriores de
 * esos mismos camiones (entregados o no), que solo sirven para saber si
 * cubrieron un retorno. Los camiones no se mezclan entre sí.
 */
export function resumirRetornos(
  viajes: readonly ViajeParaRetorno[],
  ahora: Date,
  opciones: OpcionesRetornos = {},
): ResumenRetornos {
  const mes = opciones.mes ?? mesEnSantiago(ahora);
  const ventanaHoras = opciones.ventanaHoras ?? VENTANA_RETORNO_HORAS;
  const umbralConCarga = opciones.umbralConCarga ?? UMBRAL_RETORNO_CON_CARGA;
  const ventanaMs = ventanaHoras * HORA_EN_MS;

  const porCamion = new Map<string, ViajeParaRetorno[]>();
  for (const viaje of viajes) {
    const lista = porCamion.get(viaje.vehiculoId) ?? [];
    lista.push(viaje);
    porCamion.set(viaje.vehiculoId, lista);
  }
  for (const lista of porCamion.values()) {
    lista.sort((a, b) => a.retiradoEn.getTime() - b.retiradoEn.getTime());
  }

  const detalle: RetornoDeViaje[] = [];
  for (const viaje of viajes) {
    const entregadoEn = viaje.entregadoEn;
    if (!entregadoEn || mesEnSantiago(entregadoEn) !== mes) {
      continue;
    }
    const delCamion = porCamion.get(viaje.vehiculoId) ?? [];
    detalle.push(retornoDe(viaje, entregadoEn, delCamion, ahora, ventanaMs, umbralConCarga));
  }

  const retornos = { conCarga: 0, vacios: 0, porResolver: 0 };
  let sinUbicacion = 0;
  let kmVacios = 0;
  let kmEvitados = 0;
  let kmEvitadosSpot = 0;
  for (const r of detalle) {
    if (r.estado === 'sin_ubicacion') {
      sinUbicacion += 1;
      continue;
    }
    if (r.estado === 'por_resolver') {
      retornos.porResolver += 1;
      continue;
    }
    if (r.estado === 'con_carga') {
      retornos.conCarga += 1;
    } else {
      retornos.vacios += 1;
    }
    const evitado = r.largoKm * r.fraccion;
    kmVacios += r.largoKm - evitado;
    kmEvitados += evitado;
    if (r.siguienteEsBoosterSpot) {
      kmEvitadosSpot += evitado;
    }
  }

  return {
    mes,
    viajesEntregados: detalle.length,
    sinUbicacion,
    retornos,
    kmVacios: Math.round(kmVacios),
    kmEvitados: Math.round(kmEvitados),
    kmEvitadosSpot: Math.round(kmEvitadosSpot),
    ventanaHoras,
    detalle,
  };
}
