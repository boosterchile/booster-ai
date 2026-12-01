/**
 * Reglas puras de la asignación en que el generador elige (ADR-095;
 * decisiones del PO en `.specs/asignacion-el-generador-elige` §9). Sin base
 * de datos ni reloj propio: quien llama pasa las fechas.
 *
 * El modelo de datos y las transiciones del viaje están en la migración 0097
 * y en `@booster-ai/trip-state-machine`. Los flujos que usan estas reglas
 * llegan en los frentes 3 a 6 de la spec.
 */

const MINUTO_MS = 60_000;
const HORA_MS = 60 * MINUTO_MS;
const DIA_MS = 24 * HORA_MS;

/** Las cuatro formas de asignar (ADR-095 §1). Espejo del enum `forma_asignacion`. */
export const FORMAS_ASIGNACION = ['automatica', 'elijo_yo', 'pido_ofertas', 'directa'] as const;
export type FormaAsignacion = (typeof FORMAS_ASIGNACION)[number];

export type ModalidadPorPlazo = 'inmediata' | 'programada';

/** Decisión 2 del PO: umbral entre publicar y el inicio del retiro. */
export const UMBRAL_INMEDIATA_HORAS = 24;
/** ADR-095 §4: límite de la cancelación sin cargo y tope del plazo para elegir. */
export const HORAS_ANTES_DEL_RETIRO = 2;
export const PLAZO_INMEDIATA_MINUTOS = 30;
export const PLAZO_PROGRAMADA_MINUTOS = 24 * 60;
/** El plazo más corto con el que tiene sentido esperar una elección. */
export const PLAZO_MINIMO_MINUTOS = 30;
/** ADR-095, decisión 10: invitados por defecto. Nulo en la carga = todos los que cumplen. */
export const INVITADOS_POR_DEFECTO = 5;

export interface MomentosDeCarga {
  publicadaEn: Date;
  inicioVentana: Date;
}

/** Inmediata si el retiro empieza a menos de 24 horas de publicar (decisión 2). */
export function modalidadPorPlazo({
  publicadaEn,
  inicioVentana,
}: MomentosDeCarga): ModalidadPorPlazo {
  return inicioVentana.getTime() - publicadaEn.getTime() < UMBRAL_INMEDIATA_HORAS * HORA_MS
    ? 'inmediata'
    : 'programada';
}

/** ADR-095, decisión 1: automática la inmediata y «Elijo yo» la programada. */
export function formaPorDefecto(tipo: ModalidadPorPlazo): FormaAsignacion {
  return tipo === 'inmediata' ? 'automatica' : 'elijo_yo';
}

/**
 * Formas en que aceptar es postular y el viaje se asigna cuando el generador
 * elige (ADR-095 §2): «Elijo yo» y «Pido ofertas».
 */
export const FORMAS_CON_ELECCION = ['elijo_yo', 'pido_ofertas'] as const;
export function eligeElGenerador(forma: string): forma is (typeof FORMAS_CON_ELECCION)[number] {
  return (FORMAS_CON_ELECCION as readonly string[]).includes(forma);
}

/** Hasta cuándo puede durar el plazo: 2 horas antes del inicio del retiro. */
function limiteDelPlazo(inicioVentana: Date): number {
  return inicioVentana.getTime() - HORAS_ANTES_DEL_RETIRO * HORA_MS;
}

function hayTiempoParaElegir({ publicadaEn, inicioVentana }: MomentosDeCarga): boolean {
  return limiteDelPlazo(inicioVentana) - publicadaEn.getTime() >= PLAZO_MINIMO_MINUTOS * MINUTO_MS;
}

/**
 * Formas que se ofrecen al publicar. Con el retiro a menos de 2 h 30 no queda
 * tiempo para elegir: solo «Automática» y «Directa» (decisión 3).
 */
export function formasDisponibles(momentos: MomentosDeCarga): FormaAsignacion[] {
  return hayTiempoParaElegir(momentos) ? [...FORMAS_ASIGNACION] : ['automatica', 'directa'];
}

export type PlazoEleccion =
  | { ok: true; hasta: Date }
  | { ok: false; motivo: 'sin_tiempo_para_elegir' | 'plazo_invalido' };

/**
 * Hasta cuándo puede elegir el generador (decisión 9 del ADR): lo que pidió
 * o, si no pidió, 30 minutos en la carga inmediata y 24 horas en la
 * programada. Nunca pasa de 2 horas antes del inicio de la ventana de retiro.
 *
 * El ADR fija ese tope para la inmediata; acá vale también para la
 * programada, porque es el límite del desistimiento sin cargo para quien
 * resulte elegido.
 */
export function plazoEleccion(input: MomentosDeCarga & { minutos?: number }): PlazoEleccion {
  const { publicadaEn, inicioVentana, minutos } = input;
  if (minutos !== undefined && (!Number.isInteger(minutos) || minutos <= 0)) {
    return { ok: false, motivo: 'plazo_invalido' };
  }
  if (!hayTiempoParaElegir(input)) {
    return { ok: false, motivo: 'sin_tiempo_para_elegir' };
  }
  const pedido =
    minutos ??
    (modalidadPorPlazo(input) === 'inmediata' ? PLAZO_INMEDIATA_MINUTOS : PLAZO_PROGRAMADA_MINUTOS);
  const hasta = Math.min(publicadaEn.getTime() + pedido * MINUTO_MS, limiteDelPlazo(inicioVentana));
  return { ok: true, hasta: new Date(hasta) };
}

/**
 * Cuánto dura la invitación de la forma «Directa» (decisión 6 de la spec): lo
 * mismo que el plazo para elegir. «Directa» se ofrece también con el retiro a
 * menos de 2 h 30 (decisión 3), donde ese plazo no existe: ahí la invitación
 * dura la mitad del tiempo que queda hasta el retiro, y la otra mitad queda
 * para la forma a la que pasa la carga si el invitado no acepta.
 */
export function plazoInvitacionDirecta(
  input: MomentosDeCarga & { minutos?: number },
): PlazoEleccion {
  const { publicadaEn, inicioVentana, minutos } = input;
  if (minutos !== undefined && (!Number.isInteger(minutos) || minutos <= 0)) {
    return { ok: false, motivo: 'plazo_invalido' };
  }
  const queda = inicioVentana.getTime() - publicadaEn.getTime();
  if (queda <= 0) {
    return { ok: false, motivo: 'sin_tiempo_para_elegir' };
  }
  if (hayTiempoParaElegir(input)) {
    return plazoEleccion(input);
  }
  return { ok: true, hasta: new Date(publicadaEn.getTime() + Math.floor(queda / 2)) };
}

// ---------------------------------------------------------------------------
// Desistimiento del transportista (ADR-095 §4)
// ---------------------------------------------------------------------------

export type ClasificacionDesistimiento =
  | { tardio: false }
  | { tardio: true; motivo: 'menos_de_2_horas' | 'camion_en_camino' };

/**
 * Sin costo hasta 2 horas antes del inicio de la ventana de retiro y mientras
 * el camión no haya salido. Después es tardío.
 */
export function clasificarDesistimiento(input: {
  ahora: Date;
  inicioVentana: Date;
  camionSalio: boolean;
}): ClasificacionDesistimiento {
  if (input.camionSalio) {
    return { tardio: true, motivo: 'camion_en_camino' };
  }
  if (input.inicioVentana.getTime() - input.ahora.getTime() < HORAS_ANTES_DEL_RETIRO * HORA_MS) {
    return { tardio: true, motivo: 'menos_de_2_horas' };
  }
  return { tardio: false };
}

export const DIAS_VENTANA_DESISTIMIENTOS = 90;

export interface DesistimientoPrevio {
  en: Date;
  tardio: boolean;
  /** No presentarse sin avisar cuenta como dos. */
  noPresentacion: boolean;
  /** Causa justificada acreditada: el desistimiento no cuenta. */
  causaAcreditada: boolean;
}

export type ConsecuenciaDesistimiento =
  | { tipo: 'ninguna'; puntos: 0 }
  | { tipo: 'aviso'; puntos: number }
  | { tipo: 'suspension'; dias: 7 | 30; revision: boolean; puntos: number };

/**
 * Consecuencia en la plataforma contando los últimos 90 días, incluido el
 * desistimiento que se acaba de registrar: el primero tardío es un aviso; el
 * segundo suspende 7 días la recepción de cargas de Booster Spot; el tercero,
 * 30 días y abre una revisión de la cuenta.
 */
export function consecuenciaDesistimiento(
  historial: readonly DesistimientoPrevio[],
  ahora: Date,
): ConsecuenciaDesistimiento {
  const desde = ahora.getTime() - DIAS_VENTANA_DESISTIMIENTOS * DIA_MS;
  const puntos = historial
    .filter((d) => d.tardio && !d.causaAcreditada && d.en.getTime() >= desde)
    .reduce((suma, d) => suma + (d.noPresentacion ? 2 : 1), 0);
  if (puntos === 0) {
    return { tipo: 'ninguna', puntos: 0 };
  }
  if (puntos === 1) {
    return { tipo: 'aviso', puntos };
  }
  if (puntos === 2) {
    return { tipo: 'suspension', dias: 7, revision: false, puntos };
  }
  return { tipo: 'suspension', dias: 30, revision: true, puntos };
}

export interface SuspensionPorHistorial {
  /** Hasta cuándo la empresa no recibe cargas de Booster Spot. NULL = no está suspendida. */
  hasta: Date | null;
  /** Hay una suspensión de 30 días vigente: la cuenta queda en revisión. */
  revision: boolean;
  /** Puntos de los últimos 90 días (una no presentación vale dos). */
  puntos: number;
}

/**
 * La suspensión que le corresponde a una empresa por todo su historial, a la
 * fecha `ahora`. Cada desistimiento tardío que cuenta se evalúa con los 90
 * días anteriores a él; si le toca una suspensión, corre desde ese
 * desistimiento. Se calcula de nuevo cada vez que el historial cambia
 * (un desistimiento nuevo, una causa acreditada o rechazada): así acreditar
 * una causa levanta la suspensión que ese desistimiento había causado.
 */
export function suspensionPorHistorial(
  historial: readonly DesistimientoPrevio[],
  ahora: Date,
): SuspensionPorHistorial {
  let hasta: Date | null = null;
  let revision = false;
  for (const d of historial) {
    if (!d.tardio || d.causaAcreditada || d.en.getTime() > ahora.getTime()) {
      continue;
    }
    const consecuencia = consecuenciaDesistimiento(
      historial.filter((otro) => otro.en.getTime() <= d.en.getTime()),
      d.en,
    );
    if (consecuencia.tipo !== 'suspension') {
      continue;
    }
    const fin = new Date(d.en.getTime() + consecuencia.dias * DIA_MS);
    if (fin.getTime() <= ahora.getTime()) {
      continue;
    }
    if (!hasta || fin.getTime() > hasta.getTime()) {
      hasta = fin;
    }
    revision = revision || consecuencia.revision;
  }
  return { hasta, revision, puntos: consecuenciaDesistimiento(historial, ahora).puntos };
}

/** Cuánto baja el puntaje del matching cada punto de desistimiento tardío. */
export const PENALIZACION_PUNTAJE_POR_DESISTIMIENTO = 100;

/**
 * Cada desistimiento tardío baja la posición en el orden del matching
 * (ADR-095 §4). El puntaje va de 0 a 1000.
 */
export function puntajeConDesistimientos(puntaje: number, puntos: number): number {
  return Math.max(0, puntaje - PENALIZACION_PUNTAJE_POR_DESISTIMIENTO * Math.max(0, puntos));
}
