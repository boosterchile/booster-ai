import { BALANCE_FAR_MS, SETTLE_AFTER_PARTIAL_MS, recovers, settleMs } from './analyze-fuel.js';
import { measureSpan } from './level-consumption.js';
import { distanceM, median } from './stats.js';
import { HOUR_MS, MINUTE_MS, medianLevel, pointsBetween } from './stops.js';
import type {
  DeviationReason,
  FuelAnalysis,
  FuelPoint,
  RefuelRecord,
  Stop,
  StopDeviation,
} from './types.js';

/**
 * The evidence of one deviation, for its report: the level of the day, the
 * track around it, what the truck did step by step and what each automatic
 * check says. Pure: it reads the same points and the same analysis the
 * deviation comes from. It is computed once and stored, so the report of a
 * deviation does not change when the telemetry leaves the analysis window.
 */

/** The track and the timeline go from this long before the stop to this long after. */
export const EVIDENCE_AROUND_MS = 3 * HOUR_MS;
export const EVIDENCE_LEVEL_STEP_MS = 5 * MINUTE_MS;
/** The level chart never carries more values than this: a longer window widens the step. */
export const EVIDENCE_LEVEL_MAX_VALUES = 600;
export const EVIDENCE_TRACK_MAX_POINTS = 300;
const TRACK_MIN_STEP_M = 100;
/** The level on each side of an ignition cut is the median of these minutes. */
const IGNITION_EDGE_MS = 5 * MINUTE_MS;
/** The cuts are looked for from a little before the stop to a little after. */
const IGNITION_MARGIN_MS = 2 * MINUTE_MS;
/** The engine explains a drop when what it burned is within this many points of it. */
const ENGINE_TOLERANCE_PTS = 2;

export interface EvidenceOptions {
  /** The level chart goes from here to here: the local day or days of the deviation. */
  dayStartMs: number;
  dayEndMs: number;
  /** Loads the company registered. */
  records: readonly RefuelRecord[];
  /** Level points the truck uses per 100 km in the period. Null when it is not known. */
  periodPtsPer100Km: number | null;
}

export interface EvidenceLevel {
  startMs: number;
  stepMs: number;
  /** Median level of each step; null without readings. */
  values: (number | null)[];
}

export interface TrackPoint {
  tMs: number;
  lat: number;
  lng: number;
}

export interface EvidenceStop {
  /** 1 for the first stop of the window. */
  number: number;
  startMs: number;
  endMs: number;
  lat: number;
  lng: number;
  levelStartPct: number;
  levelEndPct: number;
  kind: Stop['kind'];
  isDeviation: boolean;
}

export interface TimelineStep {
  kind: 'drive' | 'stop';
  startMs: number;
  endMs: number;
  km: number;
  levelStartPct: number | null;
  levelEndPct: number | null;
  /** Litres the engine burned in the step. Null without engine counter. */
  engineL: number | null;
  /** For a stop: its number in `stops`. */
  stop: number | null;
}

export interface IgnitionCut {
  offMs: number;
  /** Null when the key was still off at the end of the stop. */
  onMs: number | null;
  levelBeforePct: number | null;
  levelAfterPct: number | null;
}

export interface NearbyRefuel {
  tMs: number;
  source: 'detected' | 'registered';
  /** Litres of a registered load. */
  liters: number | null;
  /** Points the level rose at a detected refuel. */
  risePts: number | null;
}

export interface EvidenceChecks {
  /** Did the engine burn what the level dropped? */
  engine: {
    result: 'explains' | 'does_not_explain' | 'unknown';
    km: number;
    engineL: number | null;
    /** Points the level should have dropped: from the engine counter, or from the km. */
    expectedDropPts: number | null;
    dropPts: number;
  };
  refuel: {
    result: 'refuel_nearby' | 'none';
    /** Minutes from the nearest refuel before the stop to the stop. */
    minutesBefore: number | null;
    /** Minutes from the end of the stop to the nearest refuel after it. */
    minutesAfter: number | null;
  };
  recovery: {
    result: 'recovers' | 'does_not_recover' | 'unknown';
    levelEndPct: number;
    levelAfterPct: number | null;
  };
  ignition: {
    result: 'changes_with_ignition' | 'drops_with_ignition_on' | 'unknown';
    /** Points the level dropped across the ignition cuts. */
    dropAcrossCutsPts: number | null;
  };
  balance: {
    result: 'missing' | 'ok' | 'not_computable';
    missingL: number | null;
    toleranceL: number | null;
    reason: DeviationReason;
  };
}

export interface DeviationEvidence {
  windowStartMs: number;
  windowEndMs: number;
  /** Kilometres between the start and the end of the deviation. */
  km: number;
  level: EvidenceLevel;
  track: TrackPoint[];
  stops: EvidenceStop[];
  timeline: TimelineStep[];
  hasIgnition: boolean;
  ignitionCuts: IgnitionCut[];
  nearbyRefuels: NearbyRefuel[];
  checks: EvidenceChecks;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round1OrNull(v: number | null): number | null {
  return v != null ? round1(v) : null;
}

function hasFix(p: FuelPoint): p is FuelPoint & { lat: number; lng: number } {
  return (
    p.lat != null &&
    p.lng != null &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0)
  );
}

function levelOfDay(points: readonly FuelPoint[], fromMs: number, toMs: number): EvidenceLevel {
  const spanMs = Math.max(0, toMs - fromMs);
  const factor = Math.max(
    1,
    Math.ceil(spanMs / EVIDENCE_LEVEL_STEP_MS / EVIDENCE_LEVEL_MAX_VALUES),
  );
  const stepMs = EVIDENCE_LEVEL_STEP_MS * factor;
  const buckets: number[][] = Array.from({ length: Math.ceil(spanMs / stepMs) }, () => []);
  for (const p of points) {
    if (p.tMs < fromMs || p.tMs >= toMs || p.levelPct == null) {
      continue;
    }
    buckets[Math.floor((p.tMs - fromMs) / stepMs)]?.push(p.levelPct);
  }
  return {
    startMs: fromMs,
    stepMs,
    values: buckets.map((b) => round1OrNull(median(b))),
  };
}

function reduceTrack(points: readonly FuelPoint[]): TrackPoint[] {
  const fixes = points.filter(hasFix);
  let minStepM = TRACK_MIN_STEP_M;
  for (;;) {
    const kept: TrackPoint[] = [];
    for (const p of fixes) {
      const last = kept[kept.length - 1];
      if (!last || distanceM(last.lat, last.lng, p.lat, p.lng) >= minStepM) {
        kept.push({ tMs: p.tMs, lat: p.lat, lng: p.lng });
      }
    }
    const end = fixes[fixes.length - 1];
    const lastKept = kept[kept.length - 1];
    if (end && lastKept && lastKept.tMs !== end.tMs) {
      kept.push({ tMs: end.tMs, lat: end.lat, lng: end.lng });
    }
    if (kept.length <= EVIDENCE_TRACK_MAX_POINTS) {
      return kept;
    }
    minStepM *= 2;
  }
}

function ignitionCuts(points: readonly FuelPoint[], stop: Stop): IgnitionCut[] {
  const fromMs = stop.startMs - IGNITION_MARGIN_MS;
  const toMs = stop.endMs + IGNITION_MARGIN_MS;
  const cuts: IgnitionCut[] = [];
  let offMs: number | null = null;
  const close = (onMs: number | null) => {
    if (offMs == null) {
      return;
    }
    const afterFrom = onMs ?? stop.endMs;
    cuts.push({
      offMs,
      onMs,
      levelBeforePct: round1OrNull(
        medianLevel(
          points.filter(
            (p) => p.tMs >= (offMs as number) - IGNITION_EDGE_MS && p.tMs < (offMs as number),
          ),
        ),
      ),
      levelAfterPct: round1OrNull(
        medianLevel(pointsBetween(points, afterFrom, afterFrom + IGNITION_EDGE_MS)),
      ),
    });
    offMs = null;
  };
  for (const p of points) {
    if (p.tMs < fromMs || p.ignition == null) {
      continue;
    }
    if (p.tMs > toMs) {
      break;
    }
    if (p.ignition) {
      close(p.tMs);
    } else {
      offMs ??= p.tMs;
    }
  }
  close(null);
  return cuts;
}

function timelineOf(
  points: readonly FuelPoint[],
  stops: readonly EvidenceStop[],
  fromMs: number,
  toMs: number,
): TimelineStep[] {
  const steps: TimelineStep[] = [];
  const edge = (a: number, b: number) => round1OrNull(medianLevel(pointsBetween(points, a, b)));
  const drive = (startMs: number, endMs: number) => {
    if (endMs - startMs < MINUTE_MS || pointsBetween(points, startMs, endMs).length === 0) {
      return;
    }
    const span = measureSpan(points, startMs, endMs);
    steps.push({
      kind: 'drive',
      startMs,
      endMs,
      km: round1(span.km),
      levelStartPct: edge(startMs, Math.min(endMs, startMs + IGNITION_EDGE_MS)),
      levelEndPct: edge(Math.max(startMs, endMs - IGNITION_EDGE_MS), endMs),
      engineL: round1OrNull(span.engineL),
      stop: null,
    });
  };
  let cursorMs = fromMs;
  for (const s of stops) {
    drive(cursorMs, s.startMs);
    const span = measureSpan(points, s.startMs, s.endMs);
    steps.push({
      kind: 'stop',
      startMs: s.startMs,
      endMs: s.endMs,
      km: round1(span.km),
      levelStartPct: round1(s.levelStartPct),
      levelEndPct: round1(s.levelEndPct),
      engineL: round1OrNull(span.engineL),
      stop: s.number,
    });
    cursorMs = Math.max(cursorMs, s.endMs);
  }
  drive(cursorMs, toMs);
  return steps;
}

function nearbyRefuels(
  refuels: readonly Stop[],
  records: readonly RefuelRecord[],
  stop: Stop,
): NearbyRefuel[] {
  const fromMs = stop.startMs - BALANCE_FAR_MS;
  const toMs = stop.endMs + BALANCE_FAR_MS;
  const near: NearbyRefuel[] = [];
  for (const r of refuels) {
    // The same rule the balance uses: inside its window, or still settling when it opens.
    if (r.endMs + settleMs(r) > fromMs && r.startMs <= toMs) {
      near.push({
        tMs: r.startMs,
        source: 'detected',
        liters: null,
        risePts: round1(r.levelEndPct - r.levelStartPct),
      });
    }
  }
  for (const record of records) {
    if (record.tMs > stop.startMs - SETTLE_AFTER_PARTIAL_MS && record.tMs <= toMs) {
      near.push({ tMs: record.tMs, source: 'registered', liters: record.liters, risePts: null });
    }
  }
  return near.sort((a, b) => a.tMs - b.tMs);
}

function minutes(ms: number): number {
  return Math.round(ms / MINUTE_MS);
}

export function deviationEvidence(
  points: readonly FuelPoint[],
  analysis: FuelAnalysis,
  deviation: StopDeviation,
  opts: EvidenceOptions,
): DeviationEvidence {
  const stop = analysis.stops.find(
    (s) => s.startMs === deviation.startMs && s.endMs === deviation.endMs,
  );
  if (!stop) {
    throw new Error('The deviation is not a stop of this analysis.');
  }
  const windowStartMs = stop.startMs - EVIDENCE_AROUND_MS;
  const windowEndMs = stop.endMs + EVIDENCE_AROUND_MS;
  const around = pointsBetween(points, windowStartMs, windowEndMs);

  const stops: EvidenceStop[] = analysis.stops
    .filter((s) => s.endMs >= windowStartMs && s.startMs <= windowEndMs)
    .map((s, i) => ({
      number: i + 1,
      startMs: s.startMs,
      endMs: s.endMs,
      lat: s.lat,
      lng: s.lng,
      levelStartPct: round1(s.levelStartPct),
      levelEndPct: round1(s.levelEndPct),
      kind: s.kind,
      isDeviation: s === stop,
    }));

  const lpp = analysis.calibration.litersPerPoint;
  const lapse = measureSpan(points, stop.startMs, stop.endMs);
  const engineL = stop.engineL;
  let expectedDropPts: number | null = null;
  if (engineL != null && lpp) {
    expectedDropPts = engineL / lpp;
  } else if (opts.periodPtsPer100Km != null) {
    expectedDropPts = (lapse.km * opts.periodPtsPer100Km) / 100;
  }

  const hasIgnition = around.some((p) => p.ignition != null);
  const cuts = hasIgnition ? ignitionCuts(around, stop) : [];
  let dropAcrossCutsPts: number | null = null;
  for (const cut of cuts) {
    if (cut.levelBeforePct != null && cut.levelAfterPct != null) {
      dropAcrossCutsPts = (dropAcrossCutsPts ?? 0) + (cut.levelBeforePct - cut.levelAfterPct);
    }
  }

  const refuelStops = analysis.stops.filter((s) => s.kind === 'refuel');
  const near = nearbyRefuels(refuelStops, opts.records, stop);
  const before = near.filter((r) => r.tMs <= stop.startMs).pop();
  const after = near.find((r) => r.tMs > stop.endMs);

  let balanceResult: EvidenceChecks['balance']['result'] = 'not_computable';
  if (deviation.missingL != null) {
    // With an unverified calibration the litres are there, but the balance settles nothing.
    if (deviation.status === 'confirmed') {
      balanceResult = 'missing';
    } else if (deviation.reason !== 'unverified_calibration') {
      balanceResult = 'ok';
    }
  }

  return {
    windowStartMs,
    windowEndMs,
    km: round1(lapse.km),
    level: levelOfDay(points, opts.dayStartMs, opts.dayEndMs),
    track: reduceTrack(around),
    stops,
    timeline: timelineOf(around, stops, windowStartMs, windowEndMs),
    hasIgnition,
    ignitionCuts: cuts,
    nearbyRefuels: near,
    checks: {
      engine: {
        result:
          expectedDropPts == null
            ? 'unknown'
            : expectedDropPts >= stop.dropPts - ENGINE_TOLERANCE_PTS
              ? 'explains'
              : 'does_not_explain',
        km: round1(lapse.km),
        engineL: round1OrNull(engineL),
        expectedDropPts: round1OrNull(expectedDropPts),
        dropPts: round1(stop.dropPts),
      },
      refuel: {
        result: near.length > 0 ? 'refuel_nearby' : 'none',
        minutesBefore: before ? minutes(stop.startMs - before.tMs) : null,
        minutesAfter: after ? minutes(after.tMs - stop.endMs) : null,
      },
      recovery: {
        result:
          stop.levelAfterPct == null ? 'unknown' : recovers(stop) ? 'recovers' : 'does_not_recover',
        levelEndPct: round1(stop.levelEndPct),
        levelAfterPct: round1OrNull(stop.levelAfterPct),
      },
      ignition: {
        result: hasIgnition
          ? dropAcrossCutsPts != null && dropAcrossCutsPts >= stop.dropPts / 2
            ? 'changes_with_ignition'
            : 'drops_with_ignition_on'
          : 'unknown',
        dropAcrossCutsPts: round1OrNull(dropAcrossCutsPts),
      },
      balance: {
        result: balanceResult,
        missingL: deviation.missingL,
        toleranceL: deviation.toleranceL,
        reason: deviation.reason,
      },
    },
  };
}
