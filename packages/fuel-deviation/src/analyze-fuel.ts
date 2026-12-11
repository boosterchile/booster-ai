import { levelConsumption } from './level-consumption.js';
import { LOADS_MIN, LOAD_MATCH_MS, litersPerPointFromLoads } from './load-calibration.js';
import { median, populationStdDev, robustSigma } from './stats.js';
import {
  HOUR_MS,
  MINUTE_MS,
  REFUEL_MIN_RISE_PTS,
  detectStops,
  engineBetween,
  medianLevel,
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
/**
 * The balance reads the settled level in half an hour 2 h or more away from the
 * stop, on each side: 2 to 2.5 h when there are readings there, else the
 * nearest half hour with readings, up to `BALANCE_REACH_MS`.
 */
export const BALANCE_NEAR_MS = 120 * MINUTE_MS;
export const BALANCE_FAR_MS = 150 * MINUTE_MS;
const BALANCE_SPAN_MS = BALANCE_FAR_MS - BALANCE_NEAR_MS;
/**
 * How far from the stop the balance looks for its reference (D1). Measured with
 * 6, 12 and 24 h: with 12 the control of stops without a drop gets worse in one
 * truck, so it stays at 6.
 */
export const BALANCE_REACH_MS = 6 * HOUR_MS;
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
/** A rise of this many points or more at a stop is a refuel without waiting (D3). */
export const REFUEL_SURE_RISE_PTS = 15;
/** A smaller rise is looked at again this long after the stop. */
export const SUSTAINED_FROM_MS = 60 * MINUTE_MS;
export const SUSTAINED_TO_MS = 120 * MINUTE_MS;
/** After the 10 to 30 min the stop already carries, the recovery is looked at this far. */
export const LATE_RECOVERY_FROM_MS = 30 * MINUTE_MS;
export const LATE_RECOVERY_TO_MS = 90 * MINUTE_MS;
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
  /** Default true. The retrospective turns it off to measure the method without it. */
  validateSmallRises?: boolean | undefined;
  /** Default true. False leaves the recovery at 10 to 30 min only: the method before. */
  lateRecovery?: boolean | undefined;
  /** Default `BALANCE_REACH_MS`. The retrospective measures other reaches. */
  balanceReachMs?: number | undefined;
  /**
   * The points before this instant are context only: they give the refuels and
   * the reference levels of the first stops, and no stop that starts there is
   * reported, as a deviation or in the accumulated balance. Without it a
   * window that starts just after a refuel reports the stop that follows it
   * (`.specs/desviaciones-borde-ventana`). Default: everything is reported.
   */
  reportFromMs?: number | undefined;
  /**
   * Default true: a cycle starts at the first 10 minutes with readings under
   * `FULL_TANK_PCT`, once the level has settled after the refuel, so what the
   * engine burns with the level stuck at the top stays out
   * (`.specs/calibracion-combustible-dos-medidas`). False starts it a fixed
   * time after the refuel, as before: the retrospective uses it to compare.
   */
  cyclesBelowFull?: boolean | undefined;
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

/**
 * Start of the first 10 minutes of the cycle, from `fromMs` on, with readings
 * under `FULL_TANK_PCT`. Null when the level does not leave the top before
 * the cycle ends.
 */
function firstBelowFullMs(
  cycle: readonly FuelPoint[],
  fromMs: number,
  endMs: number,
): number | null {
  let i = 0;
  for (let t = fromMs; t + CYCLE_EDGE_MS < endMs; t += CYCLE_EDGE_MS) {
    while (i < cycle.length && (cycle[i] as FuelPoint).tMs < t) {
      i++;
    }
    let j = i;
    while (j < cycle.length && (cycle[j] as FuelPoint).tMs <= t + CYCLE_EDGE_MS) {
      j++;
    }
    const level = trimmedMeanLevel(cycle.slice(i, j));
    if (level != null && level < FULL_TANK_PCT) {
      return t;
    }
  }
  return null;
}

function calibrate(
  points: readonly FuelPoint[],
  refuels: readonly Stop[],
  declaredCapacityL: number | null,
  records: readonly RefuelRecord[],
  belowFull: boolean,
): Pick<
  Calibration,
  'litersPerPoint' | 'source' | 'cycles' | 'impliedCapacityL' | 'capacityMismatch'
> {
  const ratios: number[] = [];
  for (let k = 0; k + 1 < refuels.length; k++) {
    const a = refuels[k] as Stop;
    const b = refuels[k + 1] as Stop;
    const settledMs =
      a.endMs + (isPartial(a) ? SETTLE_AFTER_PARTIAL_MS : CYCLE_START_AFTER_FULL_MS);
    const endMs = b.startMs;
    if (settledMs >= endMs) {
      continue;
    }
    const startMs = belowFull
      ? firstBelowFullMs(pointsBetween(points, settledMs, endMs), settledMs, endMs)
      : settledMs;
    if (startMs == null) {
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

/** The level gives back half the drop or more: at 10 to 30 min, or at 30 to 90. */
export function recovers(stop: Stop): boolean {
  const late = stop.lateRecoveryPts ?? null;
  return recoversEarly(stop) || (late != null && late >= stop.dropPts / 2);
}

/** The recovery at 10 to 30 min alone: the one the stop carries from its detection. */
export function recoversEarly(stop: Stop): boolean {
  return stop.levelAfterPct != null && stop.levelAfterPct - stop.levelEndPct >= stop.dropPts / 2;
}

/**
 * The stops where the reading is altered: a drop over the threshold that the
 * level does not give back right away. The ones it gives back later are not
 * candidates, but the reading around them is not to be trusted either: the
 * references of another stop do not reach across them, and they stay out of
 * the accumulated balance.
 */
export function alteredStops(usable: readonly Stop[], thresholdPts: number): Stop[] {
  return usable.filter((s) => s.dropPts >= thresholdPts && !recoversEarly(s));
}

/**
 * Points the level gives back 30 to 90 min after the stop, adding what the
 * engine burned since it left. A refuel after the stop is not a recovery, so
 * the level is not looked at beyond the next one. Without litres per point
 * only the level counts: it is harder for a drop to count as recovered.
 */
export function lateRecoveryPts(
  points: readonly FuelPoint[],
  stop: Stop,
  refuels: readonly Stop[],
  lpp: number | null,
): number | null {
  const fromMs = stop.endMs + LATE_RECOVERY_FROM_MS;
  let toMs = stop.endMs + LATE_RECOVERY_TO_MS;
  for (const r of refuels) {
    if (r.startMs >= stop.endMs && r.startMs < toMs) {
      toMs = r.startMs;
    }
  }
  if (toMs <= fromMs) {
    return null;
  }
  // Each reading gets back what the engine had burned by then: adding the burn
  // of the whole span to a level taken in the middle of it would overstate it.
  const atLeaving = pointsBetween(points, stop.endMs, toMs).find((p) => p.engineFuelL != null);
  const base = atLeaving?.engineFuelL ?? null;
  const later = medianLevel(
    pointsBetween(points, fromMs, toMs).map((p) =>
      lpp && base != null && p.levelPct != null && p.engineFuelL != null
        ? { ...p, levelPct: p.levelPct + (p.engineFuelL - base) / lpp }
        : p,
    ),
  );
  return later == null ? null : later - stop.levelEndPct;
}

interface Span {
  fromMs: number;
  toMs: number;
}

function hasLevel(points: readonly FuelPoint[], span: Span): boolean {
  return points.some((p) => p.levelPct != null && p.tMs >= span.fromMs && p.tMs <= span.toMs);
}

/**
 * The half hour the balance reads before the stop: 2 to 2.5 h before when there
 * are readings there; else the half hour that ends at the last reading before
 * that, as long as it starts at `floorMs` or later.
 */
function referenceBefore(points: readonly FuelPoint[], stop: Stop, floorMs: number): Span | null {
  const fixed = { fromMs: stop.startMs - BALANCE_FAR_MS, toMs: stop.startMs - BALANCE_NEAR_MS };
  if (hasLevel(points, fixed)) {
    return fixed;
  }
  let last: FuelPoint | null = null;
  for (const p of points) {
    if (p.tMs >= fixed.fromMs) {
      break;
    }
    if (p.levelPct != null) {
      last = p;
    }
  }
  const span = last ? { fromMs: last.tMs - BALANCE_SPAN_MS, toMs: last.tMs } : null;
  return span && span.fromMs >= floorMs ? span : null;
}

/** The same after the stop: the half hour that starts at the first reading 2.5 h or more after. */
function referenceAfter(points: readonly FuelPoint[], stop: Stop, ceilingMs: number): Span | null {
  const fixed = { fromMs: stop.endMs + BALANCE_NEAR_MS, toMs: stop.endMs + BALANCE_FAR_MS };
  if (hasLevel(points, fixed)) {
    return fixed;
  }
  const first = points.find((p) => p.tMs > fixed.toMs && p.levelPct != null);
  const span = first ? { fromMs: first.tMs, toMs: first.tMs + BALANCE_SPAN_MS } : null;
  return span && span.toMs <= ceilingMs ? span : null;
}

export interface BalanceContext {
  /** Whether the calibration is verified: without it the balance does not confirm. */
  verified: boolean;
  /** The candidate stops of the window: the balance does not look past another one. */
  candidates: readonly Stop[];
  /** How far from the stop the balance looks for its reference. */
  reachMs: number;
}

/**
 * Whether a stop detected as a refuel is one. A rise under
 * `REFUEL_SURE_RISE_PTS` has to be there an hour later: the level one to two
 * hours after, plus what the engine burned, keeps at least half of the rise.
 * Without readings then, or with a load registered at that time, it is a refuel.
 */
export function sustainedRefuel(
  points: readonly FuelPoint[],
  stop: Stop,
  lpp: number,
  records: readonly RefuelRecord[],
): boolean {
  const rise = stop.levelEndPct - stop.levelStartPct;
  if (stop.kind !== 'refuel' || rise >= REFUEL_SURE_RISE_PTS) {
    return true;
  }
  const middleMs = (stop.startMs + stop.endMs) / 2;
  if (records.some((r) => Math.abs(r.tMs - middleMs) <= LOAD_MATCH_MS)) {
    return true;
  }
  const later = medianLevel(
    pointsBetween(points, stop.endMs + SUSTAINED_FROM_MS, stop.endMs + SUSTAINED_TO_MS),
  );
  if (later == null) {
    return true;
  }
  const engine = engineBetween(pointsBetween(points, stop.endMs, stop.endMs + SUSTAINED_TO_MS));
  const kept = later + (engine ?? 0) / lpp - stop.levelStartPct;
  return kept >= rise / 2;
}

function asNormal(stop: Stop): Stop {
  return stop.kind === 'refuel' ? { ...stop, kind: 'normal', riseNotSustained: true } : stop;
}

/**
 * The stops after which the reading is still settling: the refuels, and the
 * rises that were not one. The balance does not look across any of them.
 */
export function settlingStops(stops: readonly Stop[]): Stop[] {
  return stops.filter((s) => s.kind === 'refuel' || s.riseNotSustained);
}

/** The before/after balance of one stop. Exported for the retrospective. */
export function confirmStop(
  points: readonly FuelPoint[],
  stop: Stop,
  refuels: readonly Stop[],
  lpp: number | null,
  hasEngineCounter: boolean,
  { verified, candidates, reachMs }: BalanceContext,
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
    levelBeforeAtMs: null,
    levelAfterAtMs: null,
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
  // The search stops at a refuel still settling, at another candidate and at the reach.
  const others = candidates.filter((c) => c !== stop);
  const floorMs = Math.max(
    stop.startMs - reachMs,
    ...refuels.filter((r) => r.startMs < stop.startMs).map((r) => r.endMs + settleMs(r)),
    ...others.filter((c) => c.startMs < stop.startMs).map((c) => c.endMs),
  );
  const ceilingMs = Math.min(
    stop.endMs + reachMs,
    ...refuels.filter((r) => r.startMs > stop.endMs).map((r) => r.startMs),
    ...others.filter((c) => c.startMs > stop.endMs).map((c) => c.startMs),
  );
  const refBefore = referenceBefore(points, stop, floorMs);
  const refAfter = referenceAfter(points, stop, ceilingMs);
  const before = refBefore
    ? trimmedMeanLevel(pointsBetween(points, refBefore.fromMs, refBefore.toMs))
    : null;
  const after = refAfter
    ? trimmedMeanLevel(pointsBetween(points, refAfter.fromMs, refAfter.toMs))
    : null;
  // The counter is cumulative: what the engine burned between the two references.
  const engine = engineBetween(
    pointsBetween(points, refBefore?.fromMs ?? fromMs, refAfter?.toMs ?? toMs),
  );
  const at = {
    levelBeforeAtMs: before != null && refBefore ? refBefore.toMs : null,
    levelAfterAtMs: after != null && refAfter ? refAfter.fromMs : null,
  };
  if (before == null || after == null || engine == null) {
    return pending('no_data', {
      levelBeforePct: before,
      levelAfterPct: after,
      engineL: engine,
      ...at,
    });
  }
  // With a reference beyond the fixed slot there can be a pause without data in
  // between. If the level comes back higher by as much as a refuel, the truck
  // refuelled where the equipment did not see it: the two levels do not compare.
  const beyondFixedSlot = refBefore?.fromMs !== fromMs || refAfter?.toMs !== toMs;
  if (beyondFixedSlot && after - before >= REFUEL_MIN_RISE_PTS) {
    return pending('refuel_nearby', {
      levelBeforePct: before,
      levelAfterPct: after,
      engineL: round1(engine),
      ...at,
    });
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
    ...at,
    engineL: round1(engine),
    missingL: round1(missing),
    toleranceL: round1(2 * lpp),
    status,
    reason,
  };
}

/**
 * Whether the balance may confirm with this calibration. Measured in the truck:
 * unless it contradicts the declared capacity or the driving of the window.
 * Declared: only when the driving of the window gives the same litres per
 * point. Both comparisons use the mismatch share. A calibration measured in
 * the truck with too little driving to compare stays verified.
 */
export function verifiedCalibration(
  cal: Pick<Calibration, 'litersPerPoint' | 'source' | 'capacityMismatch'>,
  driving: number | null,
): boolean {
  const lpp = cal.litersPerPoint;
  if (lpp == null) {
    return false;
  }
  const drivingAgrees = driving != null && Math.abs(driving - lpp) / lpp <= CAPACITY_MISMATCH_SHARE;
  if (cal.source === 'declared') {
    return drivingAgrees;
  }
  return !cal.capacityMismatch && (driving == null || drivingAgrees);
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
  const hasEngineCounter = points.some((p) => p.engineFuelL != null);
  const records = opts.records ?? [];
  const detected = detectStops(points);
  const belowFull = opts.cyclesBelowFull !== false;
  // The small rises are checked with the litres per point the rises as detected
  // give; then the truck is calibrated again with the refuels that are left.
  const firstLpp = calibrate(
    points,
    detected.filter((s) => s.kind === 'refuel'),
    opts.declaredCapacityL,
    records,
    belowFull,
  ).litersPerPoint;
  const validated =
    hasEngineCounter && firstLpp != null && opts.validateSmallRises !== false
      ? detected.map((s) => (sustainedRefuel(points, s, firstLpp, records) ? s : asNormal(s)))
      : detected;
  const refuels = validated.filter((s) => s.kind === 'refuel');
  const cal = calibrate(points, refuels, opts.declaredCapacityL, records, belowFull);
  const lpp = cal.litersPerPoint;
  const burnLpp = hasEngineCounter ? lpp : null;
  const stops =
    opts.lateRecovery === false
      ? validated
      : // Only where it can matter: a drop under the lowest threshold is never a candidate.
        validated.map((s) =>
          s.kind === 'refuel' || s.dropPts < CANDIDATE_MIN_PTS || recoversEarly(s)
            ? s
            : { ...s, lateRecoveryPts: lateRecoveryPts(points, s, refuels, burnLpp) },
        );
  const driving = hasEngineCounter ? drivingLitersPerPoint(points, stops) : null;
  const verified = verifiedCalibration(cal, driving);

  const settling = settlingStops(stops);
  const usable = stops.filter((s) => evaluableStop(s, settling));
  const stopNoisePts = robustSigma(usable.map((s) => netPts(s, lpp)));
  const threshold = candidateThresholdPts(stopNoisePts);
  const altered = alteredStops(usable, threshold);
  const reportFromMs = opts.reportFromMs ?? Number.NEGATIVE_INFINITY;
  const reported = (s: Stop): boolean => s.startMs >= reportFromMs;
  // The stops before the report still bound the balance of the ones after.
  const candidates = altered.filter((s) => !recovers(s) && reported(s));
  const deviations = candidates.map((s) =>
    confirmStop(points, s, settling, lpp, hasEngineCounter, {
      verified,
      candidates: altered,
      reachMs: opts.balanceReachMs ?? BALANCE_REACH_MS,
    }),
  );

  // The accumulated balance is for the small drops: a stop that was already a
  // candidate on its own is reported (or discarded) there and does not count twice.
  const enCandidatas = new Set(altered);
  const balanceStops = usable.filter((s) => !enCandidatas.has(s) && reported(s));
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
