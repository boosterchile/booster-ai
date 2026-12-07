import { levelConsumption } from './level-consumption.js';
import { LOADS_MIN, litersPerPointFromLoads } from './load-calibration.js';
import { median, populationStdDev, robustSigma } from './stats.js';
import {
  HOUR_MS,
  MINUTE_MS,
  detectStops,
  engineBetween,
  pointsBetween,
  trimmedMeanLevel,
} from './stops.js';
import type {
  Calibration,
  DeviationReason,
  DeviationStatus,
  FuelAnalysis,
  FuelPoint,
  RefuelRecord,
  Stop,
  StopBalance,
  StopDeviation,
} from './types.js';

/** A refuel that did not reach this level is partial: the sensor reads high for hours. */
export const FULL_TANK_PCT = 95;
export const SETTLE_AFTER_PARTIAL_MS = 4 * HOUR_MS;
export const SETTLE_AFTER_FULL_MS = 90 * MINUTE_MS;
/** Under this level the sensor swings; nothing is evaluated. */
export const LOW_LEVEL_PCT = 15;
export const CANDIDATE_MIN_PTS = 5;
export const CANDIDATE_NOISE_FACTOR = 4;
export const CONFIRM_MIN_L = 30;
export const CONFIRM_MIN_SHARE_OF_ENGINE = 0.25;
/** The balance window: settled level 2 to 2.5 h before and after the stop. */
const BALANCE_NEAR_MS = 120 * MINUTE_MS;
export const BALANCE_FAR_MS = 150 * MINUTE_MS;
export const CALIBRATION_MIN_CYCLES = 3;
const CYCLE_MIN_DROP_PTS = 10;
const CYCLE_EDGE_MS = 10 * MINUTE_MS;
const CYCLE_START_AFTER_FULL_MS = 60 * MINUTE_MS;
/** The driving check reads trips that burn at least this: in a short one the noise of the level weighs too much. */
export const DRIVING_CHECK_MIN_TRIP_L = 20;
/** A trip where the level barely moved gives no ratio. */
const DRIVING_CHECK_MIN_TRIP_PTS = 1;
/** With fewer trips than this the median says nothing. */
export const DRIVING_CHECK_MIN_TRIPS = 5;
/** A trip with more than this without data is left out of the driving check. */
const DRIVING_CHECK_MAX_GAP_MS = 10 * MINUTE_MS;
/** KZXB64 had 600 L declared and its data gives ~500 (17 %): that has to show. */
export const CAPACITY_MISMATCH_SHARE = 0.15;
/** One point of AVL 89 is a whole point: σ never goes below the rounding. */
const MIN_SIGMA_PTS = 0.5;
const SIGMA_OUTLIER_PTS = 8;
export const PERIOD_FLOOR_SIGMAS = 3;

export interface AnalyzeFuelOptions {
  declaredCapacityL: number | null;
  /** Loads the company registered: they calibrate a truck without engine counter. */
  records?: readonly RefuelRecord[] | undefined;
}

function isPartial(refuel: Stop): boolean {
  return refuel.levelEndPct < FULL_TANK_PCT;
}

/** How long the reading takes to settle after this refuel. */
export function settleMs(refuel: Stop): number {
  return isPartial(refuel) ? SETTLE_AFTER_PARTIAL_MS : SETTLE_AFTER_FULL_MS;
}

/**
 * Litres per point from the driving of the window, without asking for full
 * cycles: for every long trip between two consecutive stops, what the engine
 * counter advanced over what the level dropped from the end of one stop to the
 * start of the next; the median of those trips. A refuel always happens at a
 * stop, so one the equipment did not see cannot fall inside a trip; a trip with
 * a gap in the data is left out, because a stop may hide in it. The median
 * keeps one trip with an altered reading from moving the result.
 */
export function drivingLitersPerPoint(
  points: readonly FuelPoint[],
  stops: readonly Stop[],
): number | null {
  const ratios: number[] = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1] as Stop;
    const to = stops[i] as Stop;
    const trip = pointsBetween(points, from.endMs, to.startMs);
    const engine = engineBetween(trip);
    const dropPts = from.levelEndPct - to.levelStartPct;
    if (
      engine == null ||
      engine < DRIVING_CHECK_MIN_TRIP_L ||
      dropPts < DRIVING_CHECK_MIN_TRIP_PTS ||
      hasGap(trip, from.endMs, to.startMs)
    ) {
      continue;
    }
    ratios.push(engine / dropPts);
  }
  return ratios.length >= DRIVING_CHECK_MIN_TRIPS ? median(ratios) : null;
}

function hasGap(trip: readonly FuelPoint[], fromMs: number, toMs: number): boolean {
  let last = fromMs;
  for (const p of trip) {
    if (p.tMs - last > DRIVING_CHECK_MAX_GAP_MS) {
      return true;
    }
    last = p.tMs;
  }
  return toMs - last > DRIVING_CHECK_MAX_GAP_MS;
}

function calibrate(
  points: readonly FuelPoint[],
  refuels: readonly Stop[],
  declaredCapacityL: number | null,
  records: readonly RefuelRecord[],
): Pick<
  Calibration,
  'litersPerPoint' | 'source' | 'cycles' | 'impliedCapacityL' | 'capacityMismatch'
> {
  const ratios: number[] = [];
  for (let k = 0; k + 1 < refuels.length; k++) {
    const a = refuels[k] as Stop;
    const b = refuels[k + 1] as Stop;
    const startMs = a.endMs + (isPartial(a) ? SETTLE_AFTER_PARTIAL_MS : CYCLE_START_AFTER_FULL_MS);
    const endMs = b.startMs;
    if (startMs >= endMs) {
      continue;
    }
    const level0 = trimmedMeanLevel(pointsBetween(points, startMs, startMs + CYCLE_EDGE_MS));
    const level1 = trimmedMeanLevel(pointsBetween(points, endMs - CYCLE_EDGE_MS, endMs));
    const engine = engineBetween(pointsBetween(points, startMs, endMs));
    if (
      level0 == null ||
      level1 == null ||
      engine == null ||
      level0 - level1 < CYCLE_MIN_DROP_PTS
    ) {
      continue;
    }
    ratios.push(engine / (level0 - level1));
  }
  const declared =
    declaredCapacityL != null && Number.isFinite(declaredCapacityL) && declaredCapacityL > 0
      ? declaredCapacityL
      : null;
  if (ratios.length >= CALIBRATION_MIN_CYCLES) {
    const lpp = median(ratios) as number;
    const implied = lpp * 100;
    return {
      litersPerPoint: lpp,
      source: 'truck',
      cycles: ratios.length,
      impliedCapacityL: Math.round(implied),
      capacityMismatch:
        declared != null && Math.abs(implied - declared) / declared > CAPACITY_MISMATCH_SHARE,
    };
  }
  // Without enough engine counter cycles, the registered loads are the only
  // measurement of what a level point is worth.
  const fromLoads =
    records.length >= LOADS_MIN ? litersPerPointFromLoads(levelConsumption(points), records) : null;
  if (fromLoads) {
    const implied = fromLoads.litersPerPoint * 100;
    return {
      litersPerPoint: fromLoads.litersPerPoint,
      source: 'loads',
      cycles: fromLoads.loads,
      impliedCapacityL: Math.round(implied),
      capacityMismatch:
        declared != null && Math.abs(implied - declared) / declared > CAPACITY_MISMATCH_SHARE,
    };
  }
  return {
    litersPerPoint: declared != null ? declared / 100 : null,
    source: declared != null ? 'declared' : 'none',
    cycles: ratios.length,
    impliedCapacityL: null,
    capacityMismatch: false,
  };
}

/** A normal stop over the low level that started after the last refuel settled. */
export function evaluableStop(stop: Stop, refuels: readonly Stop[]): boolean {
  if (stop.kind !== 'normal' || Math.min(stop.levelStartPct, stop.levelEndPct) < LOW_LEVEL_PCT) {
    return false;
  }
  return !refuels.some((r) => stop.startMs > r.endMs && stop.startMs - r.endMs < settleMs(r));
}

function netPts(stop: Stop, lpp: number | null): number {
  return stop.dropPts - (stop.engineL != null && lpp ? stop.engineL / lpp : 0);
}

export function recovers(stop: Stop): boolean {
  return stop.levelAfterPct != null && stop.levelAfterPct - stop.levelEndPct >= stop.dropPts / 2;
}

/** The before/after balance of one stop. Exported for the retrospective. */
export function confirmStop(
  points: readonly FuelPoint[],
  stop: Stop,
  refuels: readonly Stop[],
  lpp: number | null,
  hasEngineCounter: boolean,
  /** Whether the calibration is verified: without it the balance does not confirm. */
  verified: boolean,
): StopDeviation {
  const base = {
    startMs: stop.startMs,
    endMs: stop.endMs,
    lat: stop.lat,
    lng: stop.lng,
    dropPts: stop.dropPts,
  };
  const pending = (reason: DeviationReason, extra: Partial<StopDeviation> = {}): StopDeviation => ({
    ...base,
    levelBeforePct: null,
    levelAfterPct: null,
    engineL: null,
    missingL: null,
    toleranceL: null,
    status: 'unconfirmed',
    reason,
    ...extra,
  });
  if (!hasEngineCounter) {
    return pending('no_engine_counter');
  }
  if (lpp == null) {
    return pending('no_calibration');
  }
  const fromMs = stop.startMs - BALANCE_FAR_MS;
  const toMs = stop.endMs + BALANCE_FAR_MS;
  // A refuel inside the window, or one still settling when the window opens.
  if (refuels.some((r) => r.endMs + settleMs(r) > fromMs && r.startMs <= toMs)) {
    return pending('refuel_nearby');
  }
  const before = trimmedMeanLevel(pointsBetween(points, fromMs, stop.startMs - BALANCE_NEAR_MS));
  const after = trimmedMeanLevel(pointsBetween(points, stop.endMs + BALANCE_NEAR_MS, toMs));
  const engine = engineBetween(pointsBetween(points, fromMs, toMs));
  if (before == null || after == null || engine == null) {
    return pending('no_data', { levelBeforePct: before, levelAfterPct: after, engineL: engine });
  }
  const missing = (before - after) * lpp - engine;
  const confirmed = missing >= Math.max(CONFIRM_MIN_L, CONFIRM_MIN_SHARE_OF_ENGINE * engine);
  let status: DeviationStatus = confirmed ? 'confirmed' : 'discarded';
  let reason: DeviationReason = confirmed ? 'missing_liters' : 'balance_ok';
  if (confirmed && !verified) {
    status = 'unconfirmed';
    reason = 'unverified_calibration';
  }
  return {
    ...base,
    levelBeforePct: before,
    levelAfterPct: after,
    engineL: round1(engine),
    missingL: round1(missing),
    toleranceL: round1(2 * lpp),
    status,
    reason,
  };
}

/**
 * Whether the balance may confirm with this calibration. Measured in the truck:
 * unless it contradicts the declared capacity. Declared: only when the driving
 * of the window gives the same litres per point, within the mismatch share.
 */
function verifiedCalibration(
  cal: Pick<Calibration, 'litersPerPoint' | 'source' | 'capacityMismatch'>,
  driving: number | null,
): boolean {
  const lpp = cal.litersPerPoint;
  if (lpp == null) {
    return false;
  }
  if (cal.source === 'declared') {
    return driving != null && Math.abs(driving - lpp) / lpp <= CAPACITY_MISMATCH_SHARE;
  }
  return !cal.capacityMismatch;
}

/** A drop of this many points at a stop, not recovered, is a candidate. */
export function candidateThresholdPts(stopNoisePts: number): number {
  return Math.max(CANDIDATE_MIN_PTS, CANDIDATE_NOISE_FACTOR * stopNoisePts);
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Fuel deviations of one truck. `points` must be that truck's, sorted by `tMs`.
 * The client sees only `confirmed` (D1); Booster sees the rest.
 */
export function analyzeFuel(points: readonly FuelPoint[], opts: AnalyzeFuelOptions): FuelAnalysis {
  const stops = detectStops(points);
  const refuels = stops.filter((s) => s.kind === 'refuel');
  const hasEngineCounter = points.some((p) => p.engineFuelL != null);
  const cal = calibrate(points, refuels, opts.declaredCapacityL, opts.records ?? []);
  const lpp = cal.litersPerPoint;
  const driving = hasEngineCounter ? drivingLitersPerPoint(points, stops) : null;
  const verified = verifiedCalibration(cal, driving);

  const usable = stops.filter((s) => evaluableStop(s, refuels));
  const stopNoisePts = robustSigma(usable.map((s) => netPts(s, lpp)));
  const threshold = candidateThresholdPts(stopNoisePts);
  const candidates = usable.filter((s) => s.dropPts >= threshold && !recovers(s));
  const deviations = candidates.map((s) =>
    confirmStop(points, s, refuels, lpp, hasEngineCounter, verified),
  );

  // The accumulated balance is for the small drops: a stop that was already a
  // candidate on its own is reported (or discarded) there and does not count twice.
  const enCandidatas = new Set(candidates);
  const balanceStops = usable.filter((s) => !enCandidatas.has(s));
  const nets = balanceStops.map((s) => netPts(s, lpp));
  const stopSigmaPts = Math.max(
    MIN_SIGMA_PTS,
    populationStdDev(nets.filter((v) => Math.abs(v) < SIGMA_OUTLIER_PTS)),
  );
  const calibration: Calibration = {
    ...cal,
    drivingLitersPerPoint: driving,
    verified,
    stopNoisePts,
    stopSigmaPts,
  };

  const sum = nets.reduce((a, b) => a + b, 0);
  const floorPts = PERIOD_FLOOR_SIGMAS * stopSigmaPts * Math.sqrt(balanceStops.length);
  const exceeds = balanceStops.length > 0 && sum > floorPts;
  const stopBalance: StopBalance = {
    stops: balanceStops.length,
    netPts: round1(sum),
    netL: lpp != null ? round1(sum * lpp) : null,
    floorL: lpp != null ? round1(floorPts * lpp) : null,
    exceeds,
    status: exceeds
      ? hasEngineCounter && lpp != null && verified
        ? 'confirmed'
        : 'unconfirmed'
      : 'discarded',
  };

  return { stops, calibration, deviations, stopBalance };
}
