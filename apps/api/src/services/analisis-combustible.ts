import {
  type DeviationEvidence,
  type DeviationReason,
  type DeviationStatus,
  EVIDENCE_AROUND_MS,
  type FuelPoint,
  MOVING_SPEED_KMH,
  type MovementReading,
  type MovementReason,
  type PeriodReport,
  type PlaceKind,
  RECENT_READINGS,
  type SourceCensus,
  analyzeFuel,
  detectFuelSource,
  deviationEvidence,
  levelConsumption,
  periodReport,
  reconcilePeriod,
  reconcileRefuels,
  stoppedSendingAtMs,
} from '@booster-ai/fuel-deviation';
import {
  type AnalisisCombustible,
  type BalanceMesEntrada,
  CARGAS_PARA_CALIBRAR,
  type CombustibleVehiculo,
  type ConsumoNivelEntrada,
  DIAS_ANALISIS_COMBUSTIBLE,
  type DatosDesviacion,
  type DesviacionConfirmadaEntrada,
  type DeteccionFuente,
  type EstadoDesviacion,
  type EvidenciaDesviacion,
  type FuenteDetectada,
  type LecturaMovimiento,
  type LugarCombustible,
  MARGEN_CONTEXTO_COMBUSTIBLE_HORAS,
  MAX_VALORES_SERIE_NIVEL,
  type MotivoDesviacion,
  type MotivoMovimiento,
  type NivelSinCalibrarEntrada,
  VERSION_EVIDENCIA_DESVIACION,
  VERSION_METODO_COMBUSTIBLE,
  analisisCombustibleSchema,
  fuenteDetectadaSchema,
  lecturaParaCliente,
} from '@booster-ai/shared-schemas';
import { type SQL, and, eq, gte, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import {
  analisisCombustible,
  cargasCombustible,
  empresas,
  solicitudesBooster,
  sucursalesEmpresa,
  telemetryPoints,
  vehicles,
} from '../db/schema.js';
import {
  type CoberturaCorrida,
  type ResultadoMarcas,
  guardarDesviaciones,
  marcarDesviacionesAusentes,
  sinMarcas,
} from './desviaciones-combustible.js';

/**
 * Análisis de combustible por camión (`.specs/desviacion-combustible-confiable`,
 * plan, entrega 3a). Un trabajo programado lo calcula camión por camión sobre
 * 30 días y lo guarda en `analisis_combustible`; las pantallas leen lo guardado.
 */

const MS_DIA = 86_400_000;
/**
 * Tope de puntos de un camión por análisis. Un camión manda de 80.000 a
 * 175.000 puntos en 30 días; con más, se quedan los más recientes. Cada punto
 * convertido pesa ~150 bytes: 250.000 son ~40 MB, de a un camión por vez.
 */
export const MAX_PUNTOS_SERIE = 250_000;
/** Filas por consulta: en memoria queda una tanda de filas y los puntos ya convertidos. */
export const FILAS_POR_TANDA_SERIE = 5_000;

const ESTADO: Record<DeviationStatus, EstadoDesviacion> = {
  confirmed: 'confirmada',
  unconfirmed: 'sin_confirmar',
  discarded: 'descartada',
};

const MOTIVO: Record<DeviationReason, MotivoDesviacion> = {
  missing_liters: 'faltan_litros',
  balance_ok: 'balance_cuadra',
  no_engine_counter: 'sin_contador_motor',
  no_calibration: 'sin_calibracion',
  unverified_calibration: 'calibracion_sin_comprobar',
  no_data: 'sin_datos',
  refuel_nearby: 'carga_cercana',
};

const LECTURA: Record<MovementReading, LecturaMovimiento> = {
  refuel: 'carga',
  no_deviation: 'sin_desviacion',
  level_rise: 'subida_nivel',
  not_evaluated: 'no_se_evalua',
  deviation: 'desviacion',
};

const MOTIVO_MOVIMIENTO: Record<MovementReason, MotivoMovimiento> = {
  refuel: 'carga',
  low_level: 'nivel_bajo',
  rise_without_reading_after: 'subida_sin_lectura_en_marcha',
  rise_not_held: 'subida_no_se_mantiene',
  settling: 'asentando',
  small_rise: 'subida_menor',
  recovers: 'se_recupera',
  not_recovered: 'no_se_recupera',
};

const TIPO_LUGAR: Record<PlaceKind, LugarCombustible['tipo']> = {
  base: 'base',
  refuel: 'carga',
  other: 'otro',
};

/** Una sucursal de la empresa a menos de esto le da su nombre al lugar. */
export const RADIO_SUCURSAL_M = 300;
/** Una detención a menos de esto de un lugar del informe del período es ese lugar. */
const RADIO_LUGAR_M = 400;

const ORIGEN = {
  truck: 'camion',
  loads: 'cargas',
  declared: 'declarada',
  none: 'ninguna',
} as const;

const FUENTE_DETECTADA: Record<ReturnType<typeof detectFuelSource>['source'], FuenteDetectada> = {
  counter_and_level: 'contador_y_nivel',
  counter: 'contador',
  level: 'nivel',
  none: 'ninguna',
};

const ZONA = 'America/Santiago';

/** Minutos que Santiago está adelantado (negativo: atrasado) respecto de UTC en ese instante. */
function desfaseSantiagoMin(instante: Date): number {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONA,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(instante);
  const v = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  const comoUtc = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'));
  return Math.round((comoUtc - Math.floor(instante.getTime() / 60_000) * 60_000) / 60_000);
}

/** El día 1 del mes en curso a las 00:00 de Santiago. */
export function inicioMesSantiago(ahora: Date): Date {
  const local = new Date(ahora.getTime() + desfaseSantiagoMin(ahora) * 60_000);
  const medianocheComoUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  let instante = medianocheComoUtc;
  for (let i = 0; i < 2; i++) {
    instante = medianocheComoUtc - desfaseSantiagoMin(new Date(instante)) * 60_000;
  }
  return new Date(instante);
}

/** Las 00:00 de Santiago del día de ese instante. */
export function inicioDiaSantiago(instante: Date): Date {
  const local = new Date(instante.getTime() + desfaseSantiagoMin(instante) * 60_000);
  const medianocheComoUtc = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
  );
  let ms = medianocheComoUtc;
  for (let i = 0; i < 2; i++) {
    ms = medianocheComoUtc - desfaseSantiagoMin(new Date(ms)) * 60_000;
  }
  return new Date(ms);
}

const filaSerieSchema = z.object({
  t: z.coerce.date(),
  lat: z.union([z.string(), z.number()]).nullable(),
  lng: z.union([z.string(), z.number()]).nullable(),
  v: z.union([z.string(), z.number()]).nullable(),
  n89: z.union([z.string(), z.number()]).nullable(),
  c83: z.union([z.string(), z.number()]).nullable(),
  /** IO 239, la llave de contacto: 1 puesta, 0 cortada. */
  k239: z.union([z.string(), z.number()]).nullable().optional(),
});
export type FilaSerie = z.input<typeof filaSerieSchema>;

function numero(valor: string | number | null): number | null {
  if (valor == null) {
    return null;
  }
  const n = typeof valor === 'number' ? valor : Number(valor);
  return Number.isFinite(n) ? n : null;
}

/** Una fila de la lectura al minuto como punto del método. IO 83 viene en décimas de litro. */
export function filaASerie(fila: FilaSerie): FuelPoint {
  const f = filaSerieSchema.parse(fila);
  const nivel = numero(f.n89);
  const contador = numero(f.c83);
  const llave = numero(f.k239 ?? null);
  return {
    tMs: f.t.getTime(),
    lat: numero(f.lat),
    lng: numero(f.lng),
    speedKmh: numero(f.v),
    levelPct: nivel != null && nivel >= 0 && nivel <= 100 ? nivel : null,
    engineFuelL: contador != null && contador > 0 ? contador / 10 : null,
    // Solo si el equipo la manda: la evidencia de una desviación la usa.
    ...(llave === 0 || llave === 1 ? { ignition: llave === 1 } : {}),
  };
}

/**
 * Todos los puntos de un camión en la ventana, solo con lo que usa el método.
 * Sin reducir: el sensor manda lecturas sueltas muy fuera de lugar y la
 * mediana de cada borde de detención las absorbe solo con todos los puntos
 * (con uno cada 10 s, KZXB64 pasaba a mostrar una desviación falsa). Se lee
 * de la más nueva a la más vieja, por tandas, hasta el tope.
 */
export async function leerSerieCombustible(
  db: Db,
  vehiculoId: string,
  desde: Date,
  hasta: Date,
): Promise<FuelPoint[]> {
  const t = telemetryPoints;
  const puntos: FuelPoint[] = [];
  let antesDe: Date | null = null;
  while (puntos.length < MAX_PUNTOS_SERIE) {
    const limite = Math.min(FILAS_POR_TANDA_SERIE, MAX_PUNTOS_SERIE - puntos.length);
    const corte: SQL = antesDe ? sql`AND ${t.timestampDevice} < ${antesDe}` : sql``;
    // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
    const resultado: { rows: unknown[] } = await db.execute(sql`
      SELECT
        ${t.timestampDevice} AS t,
        ${t.latitude} AS lat,
        ${t.longitude} AS lng,
        ${t.speedKmh} AS v,
        ${t.ioData} ->> '89' AS n89,
        ${t.ioData} ->> '83' AS c83,
        ${t.ioData} ->> '239' AS k239
      FROM ${t}
      WHERE ${t.vehicleId} = ${vehiculoId}
        AND ${t.timestampDevice} >= ${desde}
        AND ${t.timestampDevice} <= ${hasta}
        ${corte}
      ORDER BY ${t.timestampDevice} DESC
      LIMIT ${limite}
    `);
    const tanda: FuelPoint[] = (resultado.rows as FilaSerie[]).map(filaASerie);
    for (const punto of tanda) {
      puntos.push(punto);
    }
    const ultimo: FuelPoint | undefined = tanda[tanda.length - 1];
    if (tanda.length < limite || !ultimo) {
      break;
    }
    antesDe = new Date(ultimo.tMs);
  }
  return puntos.reverse();
}

const numeroSqlSchema = z.union([z.string(), z.number()]).nullable();
const instanteSqlSchema = z.union([z.string(), z.date()]).nullable();

const filaCensoSchema = z.object({
  recientes: numeroSqlSchema,
  en_movimiento: z.boolean(),
  recientes83: numeroSqlSchema,
  recientes89: numeroSqlSchema,
  ultima83: instanteSqlSchema,
  avance83: numeroSqlSchema,
  ultima89: instanteSqlSchema,
  distintos89: numeroSqlSchema,
});

function instanteMs(valor: string | Date | null): number | null {
  if (valor == null) {
    return null;
  }
  const ms = (valor instanceof Date ? valor : new Date(valor)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Una fila del censo como entrada de la detección. IO 83 viene en décimas de litro. */
export function filaACenso(fila: unknown): SourceCensus {
  const f = filaCensoSchema.parse(fila);
  const avance = numero(f.avance83);
  return {
    recentReadings: numero(f.recientes) ?? 0,
    recentWhileMoving: f.en_movimiento,
    recentCounterReadings: numero(f.recientes83) ?? 0,
    recentLevelReadings: numero(f.recientes89) ?? 0,
    counterLastMs: instanteMs(f.ultima83),
    counterAdvanceL: avance != null ? avance / 10 : null,
    levelLastMs: instanteMs(f.ultima89),
    levelDistinct: numero(f.distintos89) ?? 0,
  };
}

/** El valor numérico de un IO, o null si no viene o no es número. */
function ioNumerico(ioData: SQL, io: '83' | '89'): SQL {
  return sql`CASE WHEN ${ioData} ->> ${sql.raw(`'${io}'`)} ~ '^[0-9]+(\.[0-9]+)?$' THEN (${ioData} ->> ${sql.raw(`'${io}'`)})::numeric END`;
}

/**
 * Qué IO de combustible manda un camión ahora, con una sola consulta y sin
 * leer la serie (`.specs/combustible-claro`). Las lecturas recientes son las
 * últimas `RECENT_READINGS` en movimiento de la ventana; si el camión no se
 * movió, sus últimas lecturas. El avance del contador y los valores distintos
 * del nivel son de toda la ventana. Un valor que no es número no cuenta.
 */
export async function leerCensoFuente(
  db: Db,
  vehiculoId: string,
  desde: Date,
  hasta: Date,
): Promise<SourceCensus> {
  const t = telemetryPoints;
  const c83 = ioNumerico(sql`${t.ioData}`, '83');
  const n89 = ioNumerico(sql`${t.ioData}`, '89');
  const r83 = ioNumerico(sql.raw('r.io_data'), '83');
  const r89 = ioNumerico(sql.raw('r.io_data'), '89');
  const ventana = sql`${t.vehicleId} = ${vehiculoId}
      AND ${t.timestampDevice} >= ${desde}
      AND ${t.timestampDevice} <= ${hasta}`;
  // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
  const resultado: { rows: unknown[] } = await db.execute(sql`
    WITH mes AS (
      SELECT
        max(${t.timestampDevice}) FILTER (WHERE ${c83} IS NOT NULL) AS ultima83,
        max(${c83}) - min(${c83}) AS avance83,
        max(${t.timestampDevice}) FILTER (WHERE ${n89} IS NOT NULL) AS ultima89,
        count(DISTINCT ${n89}) AS distintos89
      FROM ${t}
      WHERE ${ventana}
    ),
    en_movimiento AS (
      SELECT ${t.ioData} AS io_data FROM ${t}
      WHERE ${ventana} AND ${t.speedKmh} > ${MOVING_SPEED_KMH}
      ORDER BY ${t.timestampDevice} DESC
      LIMIT ${RECENT_READINGS}
    ),
    ultimas AS (
      SELECT ${t.ioData} AS io_data FROM ${t}
      WHERE ${ventana}
      ORDER BY ${t.timestampDevice} DESC
      LIMIT ${RECENT_READINGS}
    ),
    recientes AS (
      SELECT io_data FROM en_movimiento
      UNION ALL
      SELECT io_data FROM ultimas WHERE NOT EXISTS (SELECT 1 FROM en_movimiento)
    )
    SELECT
      (SELECT count(*) FROM recientes) AS recientes,
      EXISTS (SELECT 1 FROM en_movimiento) AS en_movimiento,
      (SELECT count(${r83}) FROM recientes r) AS recientes83,
      (SELECT count(${r89}) FROM recientes r) AS recientes89,
      mes.ultima83, mes.avance83, mes.ultima89, mes.distintos89
    FROM mes
  `);
  return filaACenso(resultado.rows[0]);
}

function porcentaje(fraccion: number): number {
  return Math.round(fraccion * 1000) / 10;
}

function iso(ms: number | null): string | null {
  return ms != null ? new Date(ms).toISOString() : null;
}

/** La detección de la fuente con los datos que la justifican, como se guarda. */
export function deteccionDesdeCenso(censo: SourceCensus): DeteccionFuente {
  const d = detectFuelSource(censo);
  return {
    fuente: FUENTE_DETECTADA[d.source],
    lecturas_recientes: censo.recentReadings,
    en_movimiento: censo.recentWhileMoving,
    dejo_de_enviar_en: iso(stoppedSendingAtMs(censo, d)),
    contador: {
      detectado: d.counter,
      porcentaje_recientes: porcentaje(d.counterShare),
      ultima_lectura_en: iso(censo.counterLastMs),
      avance_l: censo.counterAdvanceL != null ? redondear1(censo.counterAdvanceL) : null,
    },
    nivel: {
      detectado: d.level,
      porcentaje_recientes: porcentaje(d.levelShare),
      ultima_lectura_en: iso(censo.levelLastMs),
      valores_distintos: censo.levelDistinct,
    },
  };
}

/** Un lugar con nombre de la empresa: una sucursal con coordenadas. */
export interface LugarConNombre {
  nombre: string;
  lat: number;
  lng: number;
}

function metrosEntre(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dy = (a.lat - b.lat) * 111_320;
  const dx = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/**
 * Los lugares del informe con su nombre: el de la sucursal si hay una a menos
 * de 300 m; si no, «Base habitual» (donde el camión más pernocta), «Lugar de
 * carga» y «Lugar A», «Lugar B»… por repetición.
 */
export function nombrarLugares(
  lugares: PeriodReport['places'],
  conNombre: readonly LugarConNombre[],
): LugarCombustible[] {
  const cargas = lugares.filter((l) => l.kind === 'refuel').length;
  let carga = 0;
  const porRepeticion = lugares
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.kind === 'other')
    .sort((a, b) => b.l.movements - a.l.movements || a.i - b.i)
    .map(({ i }) => i);
  return lugares.map((l, i) => {
    const base = { lat: l.lat, lng: l.lng, movimientos: l.movements };
    const sucursal = conNombre.find((s) => metrosEntre(s, l) < RADIO_SUCURSAL_M);
    if (sucursal) {
      return { ...base, tipo: 'sucursal' as const, nombre: sucursal.nombre };
    }
    if (l.kind === 'base') {
      return { ...base, tipo: TIPO_LUGAR.base, nombre: 'Base habitual' };
    }
    if (l.kind === 'refuel') {
      carga += 1;
      return {
        ...base,
        tipo: TIPO_LUGAR.refuel,
        nombre: cargas > 1 ? `Lugar de carga ${carga}` : 'Lugar de carga',
      };
    }
    const orden = porRepeticion.indexOf(i);
    const letra = String.fromCharCode(65 + (orden % 26));
    const vuelta = Math.floor(orden / 26);
    return {
      ...base,
      tipo: TIPO_LUGAR.other,
      nombre: `Lugar ${letra}${vuelta > 0 ? vuelta + 1 : ''}`,
    };
  });
}

export interface CargaParaAnalisis {
  id: string;
  cargadaEn: Date;
  litros: number;
}

function redondear1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Una desviación como la guarda el trabajo (`.specs/informe-combustible-descargable`,
 * entrega 2): su estado, lo que se sabía del camión y la evidencia del informe.
 */
export interface DesviacionParaGuardar {
  inicio: Date;
  fin: Date;
  estado: EstadoDesviacion;
  datos: DatosDesviacion;
  evidencia: EvidenciaDesviacion;
  /** Si la serie ya cubre las 3 horas posteriores: antes de eso la evidencia puede crecer. */
  evidenciaCompleta: boolean;
}

const RESULTADO_MOTOR = {
  explains: 'lo_explica',
  does_not_explain: 'no_lo_explica',
  unknown: 'sin_dato',
} as const;
const RESULTADO_RECUPERACION = {
  recovers: 'se_recupera',
  does_not_recover: 'no_se_recupera',
  unknown: 'sin_dato',
} as const;
const RESULTADO_CONTACTO = {
  changes_with_ignition: 'cambia_al_dar_contacto',
  drops_with_ignition_on: 'baja_con_contacto',
  unknown: 'sin_dato',
} as const;
const RESULTADO_BALANCE = {
  missing: 'faltan_litros',
  ok: 'cuadra',
  not_computable: 'no_se_puede_calcular',
} as const;

/** El nombre del lugar más cercano del informe del período, si está a menos de 400 m. */
function nombreDeLugar(
  lugares: readonly LugarCombustible[],
  punto: { lat: number; lng: number },
): string | null {
  let mejor: { nombre: string; metros: number } | null = null;
  for (const lugar of lugares) {
    const metros = metrosEntre(lugar, punto);
    if (metros < RADIO_LUGAR_M && (!mejor || metros < mejor.metros)) {
      mejor = { nombre: lugar.nombre, metros };
    }
  }
  return mejor?.nombre ?? null;
}

function evidenciaGuardable(
  e: DeviationEvidence,
  lugares: readonly LugarCombustible[],
): EvidenciaDesviacion {
  const c = e.checks;
  return {
    version: VERSION_EVIDENCIA_DESVIACION,
    ventana_desde: new Date(e.windowStartMs).toISOString(),
    ventana_hasta: new Date(e.windowEndMs).toISOString(),
    km: e.km,
    nivel: {
      desde: new Date(e.level.startMs).toISOString(),
      paso_min: e.level.stepMs / 60_000,
      valores: e.level.values,
    },
    recorrido: e.track.map((p) => ({ t: new Date(p.tMs).toISOString(), lat: p.lat, lng: p.lng })),
    detenciones: e.stops.map((d) => ({
      numero: d.number,
      desde: new Date(d.startMs).toISOString(),
      hasta: new Date(d.endMs).toISOString(),
      lat: d.lat,
      lng: d.lng,
      nivel_inicio_pct: d.levelStartPct,
      nivel_fin_pct: d.levelEndPct,
      tipo: d.kind === 'refuel' ? ('carga' as const) : ('normal' as const),
      es_desviacion: d.isDeviation,
      lugar: nombreDeLugar(lugares, d),
    })),
    cronologia: e.timeline.map((t) => ({
      tipo: t.kind === 'drive' ? ('marcha' as const) : ('detencion' as const),
      desde: new Date(t.startMs).toISOString(),
      hasta: new Date(t.endMs).toISOString(),
      km: t.km,
      nivel_inicio_pct: t.levelStartPct,
      nivel_fin_pct: t.levelEndPct,
      motor_l: t.engineL,
      detencion: t.stop,
    })),
    tiene_contacto: e.hasIgnition,
    cortes_contacto: e.ignitionCuts.map((k) => ({
      apagado_en: new Date(k.offMs).toISOString(),
      encendido_en: iso(k.onMs),
      nivel_antes_pct: k.levelBeforePct,
      nivel_despues_pct: k.levelAfterPct,
    })),
    cargas_cercanas: e.nearbyRefuels.map((r) => ({
      en: new Date(r.tMs).toISOString(),
      origen: r.source === 'detected' ? ('detectada' as const) : ('registrada' as const),
      litros: r.liters,
      subida_puntos: r.risePts,
    })),
    comprobaciones: {
      consumo_motor: {
        resultado: RESULTADO_MOTOR[c.engine.result],
        km: c.engine.km,
        motor_l: c.engine.engineL,
        baja_esperada_puntos: c.engine.expectedDropPts,
        baja_puntos: c.engine.dropPts,
      },
      carga_cercana: {
        resultado: c.refuel.result === 'refuel_nearby' ? 'hay_carga' : 'sin_cargas',
        minutos_antes: c.refuel.minutesBefore,
        minutos_despues: c.refuel.minutesAfter,
      },
      recuperacion: {
        resultado: RESULTADO_RECUPERACION[c.recovery.result],
        nivel_fin_pct: c.recovery.levelEndPct,
        nivel_en_marcha_pct: c.recovery.levelAfterPct,
      },
      contacto: {
        resultado: RESULTADO_CONTACTO[c.ignition.result],
        baja_en_cortes_puntos: c.ignition.dropAcrossCutsPts,
      },
      balance: {
        resultado: RESULTADO_BALANCE[c.balance.result],
        faltante_l: c.balance.missingL,
        tolerancia_l: c.balance.toleranceL,
        motivo: MOTIVO[c.balance.reason],
      },
    },
  };
}

interface OpcionesAnalisis {
  puntos: readonly FuelPoint[];
  capacidadDeclaradaL: number | null;
  /** La fuente CAN provisionada del camión; null se guarda como `sin_sensor`. */
  fuenteCombustibleCan: string | null;
  /** Lo que envía el equipo en la ventana (`.specs/fuente-combustible-por-datos`). */
  deteccion: DeteccionFuente;
  cargas: readonly CargaParaAnalisis[];
  /** Sucursales de la empresa con coordenadas, para nombrar los lugares. */
  lugaresConNombre?: readonly LugarConNombre[] | undefined;
  desde: Date;
  hasta: Date;
  ahora: Date;
}

/** El análisis de un camión a partir de su serie y sus cargas registradas. Puro. */
export function armarAnalisisCombustible(opts: OpcionesAnalisis): AnalisisCombustible {
  return armarAnalisisYDesviaciones(opts).analisis;
}

/**
 * El análisis y, de la misma serie, cada desviación con la evidencia de su
 * informe. Puro. La serie sale de la ventana a los 30 días: la evidencia se
 * arma acá, mientras está en memoria.
 */
export function armarAnalisisYDesviaciones(opts: OpcionesAnalisis): {
  analisis: AnalisisCombustible;
  desviaciones: DesviacionParaGuardar[];
} {
  const registros = opts.cargas.map((c) => ({ tMs: c.cargadaEn.getTime(), liters: c.litros }));
  // Lo anterior a `desde` es el margen de contexto: el método lo usa para
  // juzgar las primeras detenciones y nada de ahí se informa
  // (`.specs/desviaciones-borde-ventana`).
  const desdeMs = opts.desde.getTime();
  const puntosVentana = opts.puntos.some((p) => p.tMs < desdeMs)
    ? opts.puntos.filter((p) => p.tMs >= desdeMs)
    : opts.puntos;
  // Sin contador del motor, las cargas registradas calibran los litros por punto (plan 3d).
  const analisis = analyzeFuel(opts.puntos, {
    declaredCapacityL: opts.capacidadDeclaradaL,
    records: registros,
    reportFromMs: desdeMs,
  });
  const cal = analisis.calibration;
  const lpp = cal.litersPerPoint;
  const tieneContador = opts.puntos.some((p) => p.engineFuelL != null);

  const conciliadas =
    lpp != null
      ? reconcileRefuels({
          points: opts.puntos,
          stops: analisis.stops,
          records: registros,
          litersPerPoint: lpp,
        })
      : registros.map((record) => ({
          record,
          matched: false,
          deliveredL: null,
          incomplete: false,
        }));

  // El período del balance: desde el día 1 del mes, o desde el primer punto de
  // telemetría si el camión empezó a reportar después.
  const inicioMesMs = inicioMesSantiago(opts.ahora).getTime();
  const inicioPeriodoMs = Math.max(inicioMesMs, puntosVentana[0]?.tMs ?? inicioMesMs);
  const cargasDelPeriodo = registros.filter(
    (r) => r.tMs > inicioPeriodoMs && r.tMs <= opts.hasta.getTime(),
  );
  const periodo =
    tieneContador && lpp != null && cargasDelPeriodo.length > 0
      ? reconcilePeriod({
          points: opts.puntos,
          records: registros,
          litersPerPoint: lpp,
          startMs: inicioPeriodoMs,
          endMs: opts.hasta.getTime(),
        })
      : null;

  // Consumo por nivel: bajadas sostenidas en marcha (plan 3c).
  const nivel = lpp != null ? levelConsumption(puntosVentana) : null;
  const consumoNivel =
    nivel && lpp != null && nivel.legs.length > 0
      ? {
          tramos: nivel.legs.length,
          cargas: nivel.refuels,
          km: redondear1(nivel.km),
          litros: redondear1(nivel.dropPts * lpp),
          litros_por_100_km:
            nivel.km > 0 ? redondear1((100 * nivel.dropPts * lpp) / nivel.km) : null,
          motor_l: nivel.engineL != null ? redondear1(nivel.engineL) : null,
        }
      : null;

  let ultimoNivel: FuelPoint | null = null;
  for (let i = opts.puntos.length - 1; i >= 0; i--) {
    const p = opts.puntos[i];
    if (p?.levelPct != null && p.levelPct >= 0 && p.levelPct <= 100) {
      ultimoNivel = p;
      break;
    }
  }

  // Informe del período (`.specs/informe-combustible-descargable`, entrega 1).
  const informe = periodReport(opts.puntos, analisis, { timeZone: ZONA, reportFromMs: desdeMs });
  const r = informe.summary;

  const b = analisis.stopBalance;
  const resultado: AnalisisCombustible = {
    version_metodo: VERSION_METODO_COMBUSTIBLE,
    calculado_en: opts.ahora.toISOString(),
    desde: opts.desde.toISOString(),
    hasta: opts.hasta.toISOString(),
    puntos: puntosVentana.length,
    fuente_combustible_can: opts.fuenteCombustibleCan ?? 'sin_sensor',
    fuente_detectada: opts.deteccion,
    nivel_actual:
      ultimoNivel?.levelPct != null
        ? { pct: ultimoNivel.levelPct, leido_en: new Date(ultimoNivel.tMs).toISOString() }
        : null,
    calibracion: {
      litros_por_punto: lpp != null ? Math.round(lpp * 100) / 100 : null,
      origen: ORIGEN[cal.source],
      ciclos: cal.cycles,
      capacidad_implicita_l: cal.impliedCapacityL,
      capacidad_declarada_l: opts.capacidadDeclaradaL,
      revisar_capacidad: cal.capacityMismatch,
      litros_por_punto_marcha:
        cal.drivingLitersPerPoint != null
          ? Math.round(cal.drivingLitersPerPoint * 100) / 100
          : null,
      comprobada: cal.verified,
      ruido_puntos: redondear1(cal.stopNoisePts),
      sigma_puntos: redondear1(cal.stopSigmaPts),
    },
    tiene_contador_motor: tieneContador,
    desviaciones: analisis.deviations.map((d) => ({
      desde: new Date(d.startMs).toISOString(),
      hasta: new Date(d.endMs).toISOString(),
      lat: d.lat,
      lng: d.lng,
      baja_puntos: redondear1(d.dropPts),
      nivel_antes_pct: d.levelBeforePct != null ? redondear1(d.levelBeforePct) : null,
      nivel_despues_pct: d.levelAfterPct != null ? redondear1(d.levelAfterPct) : null,
      nivel_antes_en: d.levelBeforeAtMs != null ? new Date(d.levelBeforeAtMs).toISOString() : null,
      nivel_despues_en: d.levelAfterAtMs != null ? new Date(d.levelAfterAtMs).toISOString() : null,
      motor_l: d.engineL,
      faltante_l: d.missingL,
      tolerancia_l: d.toleranceL,
      estado: ESTADO[d.status],
      motivo: MOTIVO[d.reason],
    })),
    balance_detenciones: {
      detenciones: b.stops,
      neto_puntos: b.netPts,
      neto_l: b.netL,
      piso_l: b.floorL,
      supera: b.exceeds,
      estado: ESTADO[b.status],
    },
    balance_mes: periodo
      ? {
          desde: new Date(inicioPeriodoMs).toISOString(),
          hasta: opts.hasta.toISOString(),
          cargado_l: periodo.loadedL,
          motor_l: periodo.engineL,
          cambio_estanque_l: periodo.stockChangeL,
          faltante_l: periodo.missingL,
          tolerancia_l: periodo.toleranceL,
          supera: periodo.exceeds,
        }
      : null,
    consumo_nivel: consumoNivel,
    resumen: {
      km: redondear1(r.km),
      dias_con_reporte: r.daysWithReport,
      dias_con_lectura: r.daysWithLevel,
      detenciones_detectadas: r.stopsDetected,
      detenciones_evaluadas: r.stopsEvaluated,
      umbral_puntos: redondear1(r.thresholdPts),
      baja_nivel_puntos: redondear1(r.levelDropPts),
      baja_nivel_km: redondear1(r.levelDropKm),
      tramos_sin_dato: r.gaps.map((g) => ({
        desde: new Date(g.startMs).toISOString(),
        hasta: new Date(g.endMs).toISOString(),
        km: redondear1(g.km),
      })),
    },
    movimientos: informe.movements.map((m) => ({
      desde: new Date(m.startMs).toISOString(),
      hasta: new Date(m.endMs).toISOString(),
      lat: m.lat,
      lng: m.lng,
      nivel_inicio_pct: redondear1(m.levelStartPct),
      nivel_fin_pct: redondear1(m.levelEndPct),
      cambio_puntos: redondear1(m.changePts),
      nivel_en_marcha_pct: m.levelAfterPct != null ? redondear1(m.levelAfterPct) : null,
      lectura: LECTURA[m.reading],
      motivo: MOTIVO_MOVIMIENTO[m.reason],
      asentando_desde: iso(m.settlingSinceMs),
      estado_desviacion: m.deviationStatus ? ESTADO[m.deviationStatus] : null,
      lugar: m.place,
    })),
    serie_nivel: {
      desde: informe.levelSeries.values.length > 0 ? iso(informe.levelSeries.startMs) : null,
      paso_min: informe.levelSeries.stepMs / 60_000,
      // La ventana es de 30 días: si llegara más, se quedan los más recientes.
      valores: informe.levelSeries.values.slice(-MAX_VALORES_SERIE_NIVEL),
    },
    lugares: nombrarLugares(informe.places, opts.lugaresConNombre ?? []),
    cargas: opts.cargas
      .map((c, i) => {
        const r = conciliadas[i];
        return {
          carga_id: c.id,
          cargada_en: c.cargadaEn.toISOString(),
          litros: c.litros,
          calza: r?.matched ?? false,
          entregado_l: r?.deliveredL ?? null,
          incompleta: r?.incomplete ?? false,
        };
      })
      // Las del margen calibran y concilian, pero no son cargas de la ventana.
      .filter((_, i) => (opts.cargas[i]?.cargadaEn.getTime() ?? desdeMs) >= desdeMs),
  };

  const ptsPor100Km = r.levelDropKm > 0 ? (100 * r.levelDropPts) / r.levelDropKm : null;
  const desviaciones: DesviacionParaGuardar[] = analisis.deviations.map((d, i) => {
    const detalle = resultado.desviaciones[i] as AnalisisCombustible['desviaciones'][number];
    const movimiento = resultado.movimientos.find((m) => m.desde === detalle.desde);
    const evidencia = deviationEvidence(opts.puntos, analisis, d, {
      dayStartMs: inicioDiaSantiago(new Date(d.startMs)).getTime(),
      // Hasta las 00:00 del día siguiente al del fin.
      dayEndMs: inicioDiaSantiago(
        new Date(inicioDiaSantiago(new Date(d.endMs)).getTime() + 26 * 3_600_000),
      ).getTime(),
      records: registros,
      periodPtsPer100Km: ptsPor100Km,
    });
    return {
      inicio: new Date(d.startMs),
      fin: new Date(d.endMs),
      estado: detalle.estado,
      datos: {
        detalle,
        lugar: movimiento
          ? (resultado.lugares[movimiento.lugar]?.nombre ?? null)
          : nombreDeLugar(resultado.lugares, d),
        umbral_puntos: resultado.resumen.umbral_puntos,
        tiene_contador_motor: tieneContador,
        origen_calibracion: resultado.calibracion.origen,
        analisis_calculado_en: resultado.calculado_en,
      },
      evidencia: evidenciaGuardable(evidencia, resultado.lugares),
      evidenciaCompleta: opts.hasta.getTime() >= d.endMs + EVIDENCE_AROUND_MS,
    };
  });
  return { analisis: resultado, desviaciones };
}

export interface VehiculoParaAnalisis {
  id: string;
  empresaId: string;
  capacidadEstanqueL: number | null;
  fuenteCombustibleCan: string | null;
}

export interface DepsAnalisisFlota {
  listarVehiculos: () => Promise<VehiculoParaAnalisis[]>;
  leerCenso: (vehiculoId: string, desde: Date, hasta: Date) => Promise<SourceCensus>;
  leerSerie: (vehiculoId: string, desde: Date, hasta: Date) => Promise<FuelPoint[]>;
  leerCargas: (vehiculoId: string, desde: Date, hasta: Date) => Promise<CargaParaAnalisis[]>;
  /** Sucursales con coordenadas de la empresa. Sin ella los lugares van por repetición. */
  leerLugaresConNombre?: (empresaId: string) => Promise<LugarConNombre[]>;
  guardar: (fila: {
    vehiculoId: string;
    empresaId: string;
    analisis: AnalisisCombustible;
  }) => Promise<void>;
  /** Guarda las desviaciones del camión con su evidencia. Devuelve cuántas quedaron escritas. */
  guardarDesviaciones?: (fila: {
    vehiculoId: string;
    empresaId: string;
    desviaciones: DesviacionParaGuardar[];
    ahora: Date;
  }) => Promise<number>;
  /**
   * Marca las desviaciones abiertas del camión que no vinieron en la corrida
   * (`.specs/desviaciones-fuera-del-metodo`).
   */
  marcarAusentes?: (fila: {
    vehiculoId: string;
    iniciosEnCorrida: Date[];
    ventanaDesde: Date;
    cobertura: CoberturaCorrida;
    ahora: Date;
  }) => Promise<ResultadoMarcas>;
}

/** El primer y el último punto con nivel de la serie de la corrida. */
function coberturaDe(puntos: readonly FuelPoint[], nivelDetectado: boolean): CoberturaCorrida {
  let primerNivelMs: number | null = null;
  let ultimoNivelMs: number | null = null;
  for (const p of puntos) {
    if (p.levelPct == null) {
      continue;
    }
    primerNivelMs ??= p.tMs;
    ultimoNivelMs = p.tMs;
  }
  return { primerNivelMs, ultimoNivelMs, tieneNivel: nivelDetectado && primerNivelMs != null };
}

interface LoggerMinimo {
  info: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

/**
 * Recorre la flota uno a uno: en memoria queda la serie de un solo camión.
 * Un camión que falla se registra y no corta a los demás.
 */
export async function analizarCombustibleFlota(opts: {
  ahora: Date;
  logger: LoggerMinimo;
  deps: DepsAnalisisFlota;
}): Promise<{
  analizados: number;
  fallidos: number;
  confirmadas: number;
  /** Desviaciones escritas en `desviaciones_combustible` en esta corrida. */
  desviacionesGuardadas: number;
  /** Desviaciones abiertas que no vinieron en la corrida y quedaron marcadas, por tipo. */
  desviacionesMarcadas: ResultadoMarcas['marcas'];
  detectadas: Record<FuenteDetectada, number>;
}> {
  const hasta = opts.ahora;
  const desde = new Date(hasta.getTime() - DIAS_ANALISIS_COMBUSTIBLE * MS_DIA);
  // La serie y las cargas se leen con el margen de contexto; el censo, de la ventana.
  const desdeLectura = new Date(desde.getTime() - MARGEN_CONTEXTO_COMBUSTIBLE_HORAS * 3_600_000);
  let analizados = 0;
  let fallidos = 0;
  let confirmadas = 0;
  let desviacionesGuardadas = 0;
  const desviacionesMarcadas = sinMarcas();
  const detectadas: Record<FuenteDetectada, number> = {
    contador_y_nivel: 0,
    contador: 0,
    nivel: 0,
    ninguna: 0,
  };
  const lugaresPorEmpresa = new Map<string, LugarConNombre[]>();
  for (const vehiculo of await opts.deps.listarVehiculos()) {
    try {
      const deteccion = deteccionDesdeCenso(await opts.deps.leerCenso(vehiculo.id, desde, hasta));
      detectadas[deteccion.fuente] += 1;
      // La serie se lee si el camión manda combustible, o si está configurado
      // como hasta hoy (entrega 1: lo que ve el cliente no cambia).
      const configurado = (vehiculo.fuenteCombustibleCan ?? 'sin_sensor') !== 'sin_sensor';
      const puntos =
        configurado || deteccion.fuente !== 'ninguna'
          ? await opts.deps.leerSerie(vehiculo.id, desdeLectura, hasta)
          : [];
      const cargas = await opts.deps.leerCargas(vehiculo.id, desdeLectura, hasta);
      let lugaresConNombre = lugaresPorEmpresa.get(vehiculo.empresaId);
      if (!lugaresConNombre) {
        lugaresConNombre = (await opts.deps.leerLugaresConNombre?.(vehiculo.empresaId)) ?? [];
        lugaresPorEmpresa.set(vehiculo.empresaId, lugaresConNombre);
      }
      const { analisis, desviaciones } = armarAnalisisYDesviaciones({
        puntos,
        capacidadDeclaradaL: vehiculo.capacidadEstanqueL,
        fuenteCombustibleCan: vehiculo.fuenteCombustibleCan,
        deteccion,
        cargas,
        lugaresConNombre,
        desde,
        hasta,
        ahora: opts.ahora,
      });
      await opts.deps.guardar({ vehiculoId: vehiculo.id, empresaId: vehiculo.empresaId, analisis });
      analizados += 1;
      confirmadas += analisis.desviaciones.filter((d) => d.estado === 'confirmada').length;
      if (opts.deps.guardarDesviaciones && desviaciones.length > 0) {
        // El análisis ya quedó guardado: si esto falla, la corrida siguiente
        // vuelve a encontrar la desviación mientras siga en la ventana.
        try {
          desviacionesGuardadas += await opts.deps.guardarDesviaciones({
            vehiculoId: vehiculo.id,
            empresaId: vehiculo.empresaId,
            desviaciones,
            ahora: opts.ahora,
          });
        } catch (err) {
          opts.logger.error(
            { err, vehiculoId: vehiculo.id, desviaciones: desviaciones.length },
            'guardar las desviaciones de combustible falló para un camión',
          );
        }
      }
      if (opts.deps.marcarAusentes) {
        // Va también sin desviaciones en la corrida: es justo el caso en que
        // una guardada dejó de detectarse. Si falla, el análisis ya quedó
        // guardado y la corrida siguiente lo vuelve a intentar.
        try {
          const r = await opts.deps.marcarAusentes({
            vehiculoId: vehiculo.id,
            iniciosEnCorrida: desviaciones.map((d) => d.inicio),
            ventanaDesde: desde,
            cobertura: coberturaDe(puntos, deteccion.nivel.detectado),
            ahora: opts.ahora,
          });
          for (const tipo of Object.keys(
            desviacionesMarcadas,
          ) as (keyof typeof desviacionesMarcadas)[]) {
            desviacionesMarcadas[tipo] += r.marcas[tipo];
          }
          if (r.omitidas.length > 0) {
            opts.logger.info(
              { vehiculoId: vehiculo.id, omitidas: r.omitidas },
              'desviaciones que no vinieron en la corrida quedaron sin tocar: la serie no alcanza para retirarlas',
            );
          }
        } catch (err) {
          opts.logger.error(
            { err, vehiculoId: vehiculo.id },
            'marcar las desviaciones que el método dejó de detectar falló para un camión',
          );
        }
      }
    } catch (err) {
      fallidos += 1;
      opts.logger.error(
        { err, vehiculoId: vehiculo.id },
        'análisis de combustible falló para un camión',
      );
    }
  }
  opts.logger.info(
    { analizados, fallidos, confirmadas, desviacionesGuardadas, desviacionesMarcadas, detectadas },
    'análisis de combustible de la flota listo',
  );
  return {
    analizados,
    fallidos,
    confirmadas,
    desviacionesGuardadas,
    desviacionesMarcadas,
    detectadas,
  };
}

/** Las dependencias reales del trabajo, contra la base. */
export function depsAnalisisDb(db: Db): DepsAnalisisFlota {
  return {
    listarVehiculos: async () => {
      // rls-allowlist: trabajo programado de Booster, cruza empresas a propósito.
      const filas = await db
        .select({
          id: vehicles.id,
          empresaId: vehicles.empresaId,
          capacidadEstanqueL: vehicles.capacidadEstanqueL,
          fuenteCombustibleCan: vehicles.fuenteCombustibleCan,
        })
        .from(vehicles)
        // Todos los camiones con equipo: la fuente se detecta desde los datos
        // (`.specs/fuente-combustible-por-datos`).
        .where(and(isNotNull(vehicles.teltonikaImei), ne(vehicles.vehicleStatus, 'retirado')));
      return filas.map((f) => ({
        id: f.id,
        empresaId: f.empresaId,
        capacidadEstanqueL: f.capacidadEstanqueL != null ? Number(f.capacidadEstanqueL) : null,
        fuenteCombustibleCan: f.fuenteCombustibleCan,
      }));
    },
    leerCenso: (vehiculoId, desde, hasta) => leerCensoFuente(db, vehiculoId, desde, hasta),
    leerSerie: (vehiculoId, desde, hasta) => leerSerieCombustible(db, vehiculoId, desde, hasta),
    leerCargas: async (vehiculoId, desde, hasta) => {
      // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
      const filas = await db
        .select({
          id: cargasCombustible.id,
          cargadaEn: cargasCombustible.cargadaEn,
          litros: cargasCombustible.litros,
        })
        .from(cargasCombustible)
        .where(
          and(
            eq(cargasCombustible.vehiculoId, vehiculoId),
            isNull(cargasCombustible.anuladaEn),
            gte(cargasCombustible.cargadaEn, desde),
            lte(cargasCombustible.cargadaEn, hasta),
          ),
        )
        .orderBy(cargasCombustible.cargadaEn);
      return filas.map((f) => ({ id: f.id, cargadaEn: f.cargadaEn, litros: Number(f.litros) }));
    },
    leerLugaresConNombre: async (empresaId) => {
      // rls-allowlist: trabajo programado de Booster; la empresa es la dueña del vehículo.
      const filas = await db
        .select({
          nombre: sucursalesEmpresa.nombre,
          lat: sucursalesEmpresa.latitude,
          lng: sucursalesEmpresa.longitude,
        })
        .from(sucursalesEmpresa)
        .where(
          and(
            eq(sucursalesEmpresa.empresaId, empresaId),
            eq(sucursalesEmpresa.isActive, true),
            isNull(sucursalesEmpresa.deletedAt),
            isNotNull(sucursalesEmpresa.latitude),
            isNotNull(sucursalesEmpresa.longitude),
          ),
        );
      return filas.map((f) => ({ nombre: f.nombre, lat: Number(f.lat), lng: Number(f.lng) }));
    },
    guardar: (fila) => guardarAnalisisCombustible(db, fila),
    guardarDesviaciones: (fila) => guardarDesviaciones(db, fila),
    marcarAusentes: (fila) => marcarDesviacionesAusentes(db, fila),
  };
}

export async function guardarAnalisisCombustible(
  db: Db,
  fila: { vehiculoId: string; empresaId: string; analisis: AnalisisCombustible },
): Promise<void> {
  const analisis = analisisCombustibleSchema.parse(fila.analisis);
  const valores = {
    empresaId: fila.empresaId,
    versionMetodo: analisis.version_metodo,
    calculadoEn: new Date(analisis.calculado_en),
    desde: new Date(analisis.desde),
    hasta: new Date(analisis.hasta),
    resultado: analisis,
  };
  await db
    .insert(analisisCombustible)
    .values({ vehiculoId: fila.vehiculoId, ...valores })
    .onConflictDoUpdate({ target: analisisCombustible.vehiculoId, set: valores });
}

/**
 * Si la última detección guardada del vehículo tenía contador del motor
 * (`.specs/fuente-combustible-por-datos`, entrega 2). Subconsulta para un
 * `select` sobre `vehicles`: sin análisis de esta versión, falso.
 */
export const contadorDetectadoSql = sql<boolean>`coalesce((
  SELECT (${analisisCombustible.resultado} -> 'fuente_detectada' -> 'contador' ->> 'detectado')::boolean
  FROM ${analisisCombustible}
  WHERE ${analisisCombustible.vehiculoId} = ${vehicles.id}
    AND ${analisisCombustible.versionMetodo} = ${VERSION_METODO_COMBUSTIBLE}
), false)`;

/**
 * La fuente detectada en el último análisis guardado del vehículo
 * (`.specs/fuente-combustible-por-datos`, entrega 3). Subconsulta para un
 * `select` sobre `vehicles`; se lee con `leerFuenteDetectada`.
 */
export const fuenteDetectadaSql = sql<unknown>`(
  SELECT ${analisisCombustible.resultado} -> 'fuente_detectada' ->> 'fuente'
  FROM ${analisisCombustible}
  WHERE ${analisisCombustible.vehiculoId} = ${vehicles.id}
    AND ${analisisCombustible.versionMetodo} = ${VERSION_METODO_COMBUSTIBLE}
)`;

/** Un valor que no es una fuente conocida (o sin análisis) se lee como null. */
export function leerFuenteDetectada(valor: unknown): FuenteDetectada | null {
  const leida = fuenteDetectadaSchema.safeParse(valor);
  return leida.success ? leida.data : null;
}

/** La fuente detectada de un vehículo, para las respuestas que no la traen en su `select`. */
export async function fuenteDetectadaDe(
  db: Pick<Db, 'select'>,
  vehiculoId: string,
): Promise<FuenteDetectada | null> {
  // rls-allowlist: el vehículo ya lo validó la ruta contra la empresa activa.
  const filas = await db
    .select({ fuente_detectada: fuenteDetectadaSql })
    .from(vehicles)
    .where(eq(vehicles.id, vehiculoId))
    .limit(1);
  return leerFuenteDetectada(filas[0]?.fuente_detectada);
}

/** Lee y valida un resultado guardado. Null si no valida o es de otra versión del método. */
export function leerResultado(resultado: unknown): AnalisisCombustible | null {
  const leido = analisisCombustibleSchema.safeParse(resultado);
  if (!leido.success || leido.data.version_metodo !== VERSION_METODO_COMBUSTIBLE) {
    return null;
  }
  return leido.data;
}

/**
 * Los análisis guardados de los camiones de una empresa, por vehículo, para
 * Booster Fleet. Entrega 2 de `.specs/fuente-combustible-por-datos`: el cliente
 * ve los camiones cuyo equipo manda combustible, sea cual sea la etiqueta.
 */
export async function leerAnalisisDeEmpresa(
  db: Db,
  empresaId: string,
): Promise<Map<string, AnalisisCombustible>> {
  const filas = await db
    .select({
      vehiculoId: analisisCombustible.vehiculoId,
      resultado: analisisCombustible.resultado,
    })
    .from(analisisCombustible)
    .where(eq(analisisCombustible.empresaId, empresaId));
  const porVehiculo = new Map<string, AnalisisCombustible>();
  for (const fila of filas) {
    const analisis = leerResultado(fila.resultado);
    if (analisis && lecturaDe(analisis) !== 'sin_combustible') {
      porVehiculo.set(fila.vehiculoId, analisis);
    }
  }
  return porVehiculo;
}

/**
 * Lo que el cliente ve de cada análisis (D1): solo lo confirmado. Una baja
 * confirmada en una detención es `golpe`, con su lugar. Una pérdida acumulada
 * confirmada (el balance del mes con cargas, o el de detenciones) es `hormiga`.
 */
export function desviacionesConfirmadasDe(
  analisisPorVehiculo: ReadonlyMap<string, AnalisisCombustible>,
): DesviacionConfirmadaEntrada[] {
  const lista: DesviacionConfirmadaEntrada[] = [];
  for (const [vehiculoId, analisis] of analisisPorVehiculo) {
    for (const d of analisis.desviaciones) {
      if (d.estado !== 'confirmada') {
        continue;
      }
      lista.push({
        vehiculoId,
        tipo: 'golpe',
        desde: d.desde,
        hasta: d.hasta,
        litros: d.faltante_l,
        toleranciaL: d.tolerancia_l,
        lat: d.lat,
        lon: d.lng,
      });
    }
    const mes = analisis.balance_mes;
    if (mes?.supera) {
      lista.push({
        vehiculoId,
        tipo: 'hormiga',
        desde: mes.desde,
        hasta: mes.hasta,
        litros: mes.faltante_l,
        toleranciaL: mes.tolerancia_l,
        lat: null,
        lon: null,
      });
    }
    const det = analisis.balance_detenciones;
    if (det.estado === 'confirmada') {
      lista.push({
        vehiculoId,
        tipo: 'hormiga',
        desde: analisis.desde,
        hasta: analisis.hasta,
        litros: det.neto_l,
        toleranciaL: det.piso_l,
        lat: null,
        lon: null,
      });
    }
  }
  return lista;
}

export interface FilaAnalisisPlataforma {
  vehiculoId: string;
  patente: string;
  empresaId: string;
  empresaNombre: string;
  fuenteCombustibleCan: string;
  analisis: AnalisisCombustible | null;
}

/**
 * Para el panel de Booster: los camiones con equipo y fuente CAN configurada,
 * o con un análisis guardado, de todas las empresas.
 */
export async function listarAnalisisPlataforma(db: Db): Promise<FilaAnalisisPlataforma[]> {
  // rls-allowlist: panel de plataforma (requirePlatformAdmin), cruza empresas a propósito.
  const filas = await db
    .select({
      vehiculoId: vehicles.id,
      patente: vehicles.plate,
      empresaId: vehicles.empresaId,
      empresaNombre: empresas.legalName,
      fuenteCombustibleCan: vehicles.fuenteCombustibleCan,
      resultado: analisisCombustible.resultado,
    })
    .from(vehicles)
    .innerJoin(empresas, eq(empresas.id, vehicles.empresaId))
    .leftJoin(analisisCombustible, eq(analisisCombustible.vehiculoId, vehicles.id))
    .where(
      and(
        isNotNull(vehicles.teltonikaImei),
        or(
          ne(vehicles.fuenteCombustibleCan, 'sin_sensor'),
          isNotNull(analisisCombustible.vehiculoId),
        ),
      ),
    )
    .orderBy(empresas.legalName, vehicles.plate);
  return filas.map((f) => ({
    vehiculoId: f.vehiculoId,
    patente: f.patente,
    empresaId: f.empresaId,
    empresaNombre: f.empresaNombre,
    fuenteCombustibleCan: f.fuenteCombustibleCan ?? 'sin_sensor',
    analisis: f.resultado != null ? leerResultado(f.resultado) : null,
  }));
}

/**
 * El balance del mes de cada camión para Booster Fleet (plan 3b). Los camiones
 * con contador del motor y calibración que no tienen cargas registradas en el
 * mes quedan en `sinCargas`: podrían cuadrar si la empresa las registra.
 */
export function balancesMesDe(analisisPorVehiculo: ReadonlyMap<string, AnalisisCombustible>): {
  balances: BalanceMesEntrada[];
  sinCargas: string[];
} {
  const balances: BalanceMesEntrada[] = [];
  const sinCargas: string[] = [];
  for (const [vehiculoId, analisis] of analisisPorVehiculo) {
    const mes = analisis.balance_mes;
    if (mes) {
      balances.push({
        vehiculoId,
        desde: mes.desde,
        hasta: mes.hasta,
        cargadoL: mes.cargado_l,
        motorL: mes.motor_l,
        cambioEstanqueL: mes.cambio_estanque_l,
        faltanteL: mes.faltante_l,
        toleranciaL: mes.tolerancia_l,
        supera: mes.supera,
      });
    } else if (analisis.tiene_contador_motor && analisis.calibracion.litros_por_punto != null) {
      sinCargas.push(vehiculoId);
    }
  }
  return { balances, sinCargas };
}

/**
 * El análisis guardado de un vehículo, de la versión vigente. Null si el trabajo
 * todavía no lo calculó con esta versión. No lee la telemetría.
 */
export async function analisisVigenteDeVehiculo(
  db: Pick<Db, 'select'>,
  vehiculoId: string,
): Promise<AnalisisCombustible | null> {
  const [fila] = await db
    // rls-allowlist: la ruta ya tomó el vehículo de la empresa activa.
    .select({ resultado: analisisCombustible.resultado })
    .from(analisisCombustible)
    .where(
      and(
        eq(analisisCombustible.vehiculoId, vehiculoId),
        eq(analisisCombustible.versionMetodo, VERSION_METODO_COMBUSTIBLE),
      ),
    )
    .limit(1);
  return fila ? leerResultado(fila.resultado) : null;
}

/**
 * El estado de combustible de un vehículo para su ficha (`.specs/combustible-claro`):
 * qué ve el cliente, cuántas cargas lleva y si ya pidió que configuren el
 * equipo. Null sin análisis de la versión vigente.
 */
export async function combustibleDeVehiculo(
  db: Pick<Db, 'select'>,
  vehiculoId: string,
): Promise<CombustibleVehiculo | null> {
  const analisis = await analisisVigenteDeVehiculo(db, vehiculoId);
  if (!analisis) {
    return null;
  }
  const [pedido] = await db
    // rls-allowlist: la ruta ya tomó el vehículo de la empresa activa.
    .select({ creadaEn: solicitudesBooster.creadaEn })
    .from(solicitudesBooster)
    .where(
      and(
        eq(solicitudesBooster.vehiculoId, vehiculoId),
        eq(solicitudesBooster.tipo, 'configurar_equipo_combustible'),
        eq(solicitudesBooster.estado, 'abierta'),
      ),
    )
    .limit(1);
  return {
    lectura: lecturaDe(analisis),
    cargas_registradas: analisis.cargas.length,
    cargas_necesarias: CARGAS_PARA_CALIBRAR,
    pedido_en: pedido ? pedido.creadaEn.toISOString() : null,
  };
}

function lecturaDe(analisis: AnalisisCombustible) {
  return lecturaParaCliente({
    fuente_detectada: analisis.fuente_detectada,
    origen: analisis.calibracion.origen,
  });
}

/**
 * El consumo por nivel para Booster Fleet (plan 3c): solo de los camiones que
 * mandan el nivel sin contador, con los litros por punto calibrados con las
 * cargas registradas (D1 de `fuente-combustible-por-datos`) y con bajadas
 * medidas. Los camiones con contador siguen con el consumo de sus trayectos.
 */
export function consumosNivelDe(
  analisisPorVehiculo: ReadonlyMap<string, AnalisisCombustible>,
): ConsumoNivelEntrada[] {
  const lista: ConsumoNivelEntrada[] = [];
  for (const [vehiculoId, analisis] of analisisPorVehiculo) {
    const consumo = analisis.consumo_nivel;
    if (!consumo || lecturaDe(analisis) !== 'nivel_calibrado') {
      continue;
    }
    lista.push({
      vehiculoId,
      km: consumo.km,
      litros: consumo.litros,
      litrosPor100Km: consumo.litros_por_100_km,
    });
  }
  return lista;
}

/**
 * Los camiones que solo mandan el nivel y no tienen los litros por punto
 * calibrados (D1): Booster Fleet muestra su nivel en porcentaje y pide cargas.
 */
export function nivelesSinCalibrarDe(
  analisisPorVehiculo: ReadonlyMap<string, AnalisisCombustible>,
): NivelSinCalibrarEntrada[] {
  const lista: NivelSinCalibrarEntrada[] = [];
  for (const [vehiculoId, analisis] of analisisPorVehiculo) {
    if (lecturaDe(analisis) !== 'nivel_sin_calibrar') {
      continue;
    }
    lista.push({
      vehiculoId,
      nivelPct: analisis.nivel_actual?.pct ?? null,
      leidoEn: analisis.nivel_actual?.leido_en ?? null,
      cargasRegistradas: analisis.cargas.length,
    });
  }
  return lista;
}
