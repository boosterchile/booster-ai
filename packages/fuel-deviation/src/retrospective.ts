import {
  type AnalyzeFuelOptions,
  BALANCE_REACH_MS,
  SUSTAINED_FROM_MS,
  SUSTAINED_TO_MS,
  alteredStops,
  analyzeFuel,
  candidateThresholdPts,
  confirmStop,
  evaluableStop,
  settlingStops,
} from './analyze-fuel.js';
import { HOUR_MS, MINUTE_MS, engineBetween, medianLevel } from './stops.js';
import type { FuelAnalysis, FuelPoint, Stop } from './types.js';

/**
 * Retrospective of the method over one truck and one window: how far each
 * step reaches, measured from the same points the method reads. It changes
 * nothing; it is how a change to the method is compared before and after
 * (`.specs/metodo-combustible-cobertura`, Entrega 0).
 */

/** A rise under this many points is a small one: where the false refuels are. */
export const SMALL_RISE_PTS = 15;
/** The late recovery is looked for after the window the method already checks. */
const LATE_FROM_MS = 30 * MINUTE_MS;
const LATE_TO_MS = 90 * MINUTE_MS;
/** A stop with less change than this is the control: nothing happened there. */
const CONTROL_MAX_PTS = 3;
const SIM_MIN_STOP_MS = 10 * MINUTE_MS;
const SIM_MIN_LEVEL_PCT = 30;
/** The balance needs the level 2.5 h after the stop: stops later than this are not simulated. */
const SIM_TAIL_MS = 4 * HOUR_MS;
export const SIM_MAX_STOPS = 10;
export const SIM_LITERS = [30, 50, 80] as const;
export const SIM_POINTS = [6, 10, 15] as const;

export interface RetrospectiveOptions extends AnalyzeFuelOptions {
  /** Default true. The simulations run the whole method once per stop and size. */
  simulate?: boolean;
}

export interface SimulationResult {
  /** Litres taken out. Null when the truck has no calibration: then it is `points`. */
  liters: number | null;
  /** Level points the simulated extraction lowers. Null when it is in litres. */
  points: number | null;
  stops: number;
  confirmed: number;
  discarded: number;
  notCandidate: number;
  noData: number;
  refuelNearby: number;
  /** The balance says litres are missing, with a calibration nobody verified. */
  unverifiedCalibration: number;
  /** Unconfirmed for another reason: no engine counter or no calibration. */
  other: number;
}

export interface RetrospectiveCounts {
  stops: { normal: number; evaluable: number };
  /** Of the evaluable stops: what the before/after balance could say. */
  balance: { computable: number; noData: number; refuelNearby: number; notApplicable: number };
  /**
   * Evaluable stops where nothing happened: how many the balance confirms, and
   * how many it would confirm if the calibration of the window were verified.
   */
  controlNoDrop: { stops: number; confirmed: number; unverifiedCalibration: number };
  refuels: {
    detected: number;
    withLaterData: number;
    notSustained: number;
    notSustainedSmall: number;
    /** Rises at a stop that the method no longer counts as a refuel: they were not sustained. */
    notCounted: number;
  };
  /** `lateRecoveryAcrossRefuel`: of the late recoveries, the ones with a refuel inside those 90 min. */
  candidates: {
    total: number;
    withLaterData: number;
    lateRecovery: number;
    lateRecoveryAcrossRefuel: number;
  };
  deviations: { confirmed: number; unconfirmed: number; discarded: number };
  simulations: SimulationResult[];
}

export interface WindowRetrospective extends RetrospectiveCounts {
  hasLevel: boolean;
  hasEngineCounter: boolean;
  litersPerPoint: number | null;
  calibrationSource: FuelAnalysis['calibration']['source'];
  /** Cycles between refuels, or registered loads, behind `litersPerPoint`. */
  calibrationCycles: number;
  drivingLitersPerPoint: number | null;
  calibrationVerified: boolean;
}

export interface RetrospectiveTotals extends RetrospectiveCounts {
  windows: number;
  windowsWithLevel: number;
  windowsWithEngineCounter: number;
  /** Of the windows with a calibration: how many have it verified. */
  windowsWithCalibration: number;
  windowsWithVerifiedCalibration: number;
}

function firstIndexAt(points: readonly FuelPoint[], tMs: number): number {
  let a = 0;
  let b = points.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if ((points[m] as FuelPoint).tMs < tMs) {
      a = m + 1;
    } else {
      b = m;
    }
  }
  return a;
}

/** Points with `fromMs <= tMs < toMs`. `points` is sorted, so this is a binary search. */
function span(points: readonly FuelPoint[], fromMs: number, toMs: number): FuelPoint[] {
  return points.slice(firstIndexAt(points, fromMs), firstIndexAt(points, toMs));
}

/** Level points the engine burned in the span: 0 without counter or calibration. */
function burnedPts(points: readonly FuelPoint[], lpp: number | null): number {
  const engine = engineBetween(points);
  return engine != null && lpp ? engine / lpp : 0;
}

/** What is left of the rise of a refuel one to two hours later, in points. Null without data. */
function sustainedPts(
  points: readonly FuelPoint[],
  refuel: Stop,
  lpp: number | null,
): number | null {
  const later = medianLevel(
    span(points, refuel.endMs + SUSTAINED_FROM_MS, refuel.endMs + SUSTAINED_TO_MS),
  );
  if (later == null) {
    return null;
  }
  const burned = burnedPts(span(points, refuel.endMs, refuel.endMs + SUSTAINED_TO_MS), lpp);
  return later + burned - refuel.levelStartPct;
}

/** How much of the drop of a stop the level gives back 30 to 90 min later. Null without data. */
function lateRecoveryPts(
  points: readonly FuelPoint[],
  stop: Stop,
  lpp: number | null,
): number | null {
  const later = medianLevel(span(points, stop.endMs + LATE_FROM_MS, stop.endMs + LATE_TO_MS));
  if (later == null) {
    return null;
  }
  const burned = burnedPts(span(points, stop.endMs, stop.endMs + LATE_TO_MS), lpp);
  return later + burned - stop.levelEndPct;
}

function emptySimulation(liters: number | null, points: number | null): SimulationResult {
  return {
    liters,
    points,
    stops: 0,
    confirmed: 0,
    discarded: 0,
    notCandidate: 0,
    noData: 0,
    refuelNearby: 0,
    unverifiedCalibration: 0,
    other: 0,
  };
}

/** Up to `SIM_MAX_STOPS` clean stops, spread over the window. */
function stopsToSimulate(evaluable: readonly Stop[], lastMs: number): Stop[] {
  const clean = evaluable.filter(
    (s) =>
      s.endMs - s.startMs >= SIM_MIN_STOP_MS &&
      Math.abs(s.dropPts) < CONTROL_MAX_PTS &&
      s.levelEndPct >= SIM_MIN_LEVEL_PCT &&
      s.endMs < lastMs - SIM_TAIL_MS,
  );
  const step = Math.max(1, Math.floor(clean.length / SIM_MAX_STOPS));
  return clean.filter((_, i) => i % step === 0).slice(0, SIM_MAX_STOPS);
}

/**
 * Lowers the level by `dropPts` from the middle of the stop until the next
 * refuel, as if that fuel had been taken out, and runs the whole method.
 */
function simulate(
  points: readonly FuelPoint[],
  stop: Stop,
  refuels: readonly Stop[],
  dropPts: number,
  opts: AnalyzeFuelOptions,
  into: SimulationResult,
): void {
  const fromMs = (stop.startMs + stop.endMs) / 2;
  const toMs = refuels.find((r) => r.startMs > stop.endMs)?.startMs ?? Number.POSITIVE_INFINITY;
  const changed = points.map((p) =>
    p.tMs >= fromMs && p.tMs < toMs && p.levelPct != null
      ? { ...p, levelPct: Math.max(0, p.levelPct - dropPts) }
      : p,
  );
  const margin = 5 * MINUTE_MS;
  const found = analyzeFuel(changed, opts).deviations.find(
    (d) => d.startMs <= stop.endMs + margin && d.endMs >= stop.startMs - margin,
  );
  into.stops++;
  if (!found) {
    into.notCandidate++;
  } else if (found.status === 'confirmed') {
    into.confirmed++;
  } else if (found.status === 'discarded') {
    into.discarded++;
  } else if (found.reason === 'no_data') {
    into.noData++;
  } else if (found.reason === 'refuel_nearby') {
    into.refuelNearby++;
  } else if (found.reason === 'unverified_calibration') {
    into.unverifiedCalibration++;
  } else {
    into.other++;
  }
}

/** `points` must be one truck's, sorted by `tMs`. */
export function retrospectiveWindow(
  points: readonly FuelPoint[],
  opts: RetrospectiveOptions,
): WindowRetrospective {
  const analysis = analyzeFuel(points, opts);
  const lpp = analysis.calibration.litersPerPoint;
  const hasLevel = points.some((p) => p.levelPct != null);
  const hasEngineCounter = points.some((p) => p.engineFuelL != null);
  const refuels = analysis.stops.filter((s) => s.kind === 'refuel');
  const normal = analysis.stops.filter((s) => s.kind === 'normal');
  const settling = settlingStops(analysis.stops);
  const evaluable = normal.filter((s) => evaluableStop(s, settling));
  const candidates = alteredStops(
    evaluable,
    candidateThresholdPts(analysis.calibration.stopNoisePts),
  );
  const out: WindowRetrospective = {
    hasLevel,
    hasEngineCounter,
    litersPerPoint: lpp,
    calibrationSource: analysis.calibration.source,
    calibrationCycles: analysis.calibration.cycles,
    drivingLitersPerPoint: analysis.calibration.drivingLitersPerPoint,
    calibrationVerified: analysis.calibration.verified,
    stops: { normal: normal.length, evaluable: evaluable.length },
    balance: { computable: 0, noData: 0, refuelNearby: 0, notApplicable: 0 },
    controlNoDrop: { stops: 0, confirmed: 0, unverifiedCalibration: 0 },
    refuels: {
      detected: refuels.length,
      withLaterData: 0,
      notSustained: 0,
      notSustainedSmall: 0,
      notCounted: normal.filter((s) => s.riseNotSustained).length,
    },
    candidates: {
      total: analysis.deviations.length,
      withLaterData: 0,
      lateRecovery: 0,
      lateRecoveryAcrossRefuel: 0,
    },
    deviations: { confirmed: 0, unconfirmed: 0, discarded: 0 },
    simulations: [],
  };

  for (const stop of evaluable) {
    const balance = confirmStop(points, stop, settling, lpp, hasEngineCounter, {
      verified: analysis.calibration.verified,
      candidates,
      reachMs: opts.balanceReachMs ?? BALANCE_REACH_MS,
    });
    if (balance.reason === 'no_data') {
      out.balance.noData++;
    } else if (balance.reason === 'refuel_nearby') {
      out.balance.refuelNearby++;
    } else if (balance.status === 'unconfirmed' && balance.reason !== 'unverified_calibration') {
      out.balance.notApplicable++;
    } else {
      out.balance.computable++;
    }
    if (Math.abs(stop.dropPts) < CONTROL_MAX_PTS) {
      out.controlNoDrop.stops++;
      if (balance.status === 'confirmed') {
        out.controlNoDrop.confirmed++;
      } else if (balance.reason === 'unverified_calibration') {
        out.controlNoDrop.unverifiedCalibration++;
      }
    }
  }

  for (const refuel of refuels) {
    const sustained = sustainedPts(points, refuel, lpp);
    if (sustained == null) {
      continue;
    }
    out.refuels.withLaterData++;
    const rise = refuel.levelEndPct - refuel.levelStartPct;
    if (sustained < rise / 2) {
      out.refuels.notSustained++;
      if (rise < SMALL_RISE_PTS) {
        out.refuels.notSustainedSmall++;
      }
    }
  }

  for (const deviation of analysis.deviations) {
    out.deviations[deviation.status]++;
    const stop = analysis.stops.find((s) => s.startMs === deviation.startMs);
    const late = stop ? lateRecoveryPts(points, stop, lpp) : null;
    if (stop && late != null) {
      out.candidates.withLaterData++;
      if (late >= stop.dropPts / 2) {
        out.candidates.lateRecovery++;
        if (refuels.some((r) => r.startMs >= stop.endMs && r.startMs < stop.endMs + LATE_TO_MS)) {
          out.candidates.lateRecoveryAcrossRefuel++;
        }
      }
    }
  }

  const last = points.at(-1);
  if (opts.simulate !== false && hasLevel && last) {
    const chosen = stopsToSimulate(evaluable, last.tMs);
    const sizes = lpp
      ? SIM_LITERS.map((l) => ({ sim: emptySimulation(l, null), dropPts: Math.round(l / lpp) }))
      : SIM_POINTS.map((k) => ({ sim: emptySimulation(null, k), dropPts: k }));
    for (const { sim, dropPts } of sizes) {
      for (const stop of chosen) {
        simulate(points, stop, refuels, dropPts, opts, sim);
      }
      out.simulations.push(sim);
    }
  }
  return out;
}

function addInto<T extends Record<string, number>>(total: T, part: T): void {
  for (const key of Object.keys(part) as (keyof T)[]) {
    total[key] = ((total[key] as number) + (part[key] as number)) as T[keyof T];
  }
}

export function sumRetrospectives(windows: readonly WindowRetrospective[]): RetrospectiveTotals {
  const total: RetrospectiveTotals = {
    windows: windows.length,
    windowsWithLevel: windows.filter((w) => w.hasLevel).length,
    windowsWithEngineCounter: windows.filter((w) => w.hasEngineCounter).length,
    windowsWithCalibration: windows.filter((w) => w.litersPerPoint != null).length,
    windowsWithVerifiedCalibration: windows.filter((w) => w.calibrationVerified).length,
    stops: { normal: 0, evaluable: 0 },
    balance: { computable: 0, noData: 0, refuelNearby: 0, notApplicable: 0 },
    controlNoDrop: { stops: 0, confirmed: 0, unverifiedCalibration: 0 },
    refuels: {
      detected: 0,
      withLaterData: 0,
      notSustained: 0,
      notSustainedSmall: 0,
      notCounted: 0,
    },
    candidates: { total: 0, withLaterData: 0, lateRecovery: 0, lateRecoveryAcrossRefuel: 0 },
    deviations: { confirmed: 0, unconfirmed: 0, discarded: 0 },
    simulations: [],
  };
  for (const w of windows) {
    addInto(total.stops, w.stops);
    addInto(total.balance, w.balance);
    addInto(total.controlNoDrop, w.controlNoDrop);
    addInto(total.refuels, w.refuels);
    addInto(total.candidates, w.candidates);
    addInto(total.deviations, w.deviations);
    for (const sim of w.simulations) {
      let into = total.simulations.find((x) => x.liters === sim.liters && x.points === sim.points);
      if (!into) {
        into = emptySimulation(sim.liters, sim.points);
        total.simulations.push(into);
      }
      const { liters: _l, points: _p, ...counts } = sim;
      const { liters: _tl, points: _tp, ...acc } = into;
      addInto(acc, counts);
      Object.assign(into, acc);
    }
  }
  return total;
}
