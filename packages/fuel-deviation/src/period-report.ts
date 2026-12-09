import {
  FULL_TANK_PCT,
  LOW_LEVEL_PCT,
  SETTLE_AFTER_FULL_MS,
  SETTLE_AFTER_PARTIAL_MS,
  candidateThresholdPts,
  settlingStops,
} from './analyze-fuel.js';
import { WINDOW_MS, levelConsumption, measureSpan } from './level-consumption.js';
import { distanceM, median } from './stats.js';
import { HOUR_MS } from './stops.js';
import type { DeviationStatus, FuelAnalysis, FuelPoint, Stop } from './types.js';

/**
 * What the period report of a truck shows besides the deviations: how much
 * was reviewed, the stops where the level moved and how each one reads, the
 * level over the period and the places that repeat. Pure: it reads the same
 * points and the same analysis the deviations come from.
 */

/** Stops closer than this are the same place. */
export const PLACE_RADIUS_M = 400;
/**
 * A stretch this long without a level reading in which the truck drove this
 * far is named in the report. Parked with the engine off there is nothing to read.
 */
export const LEVEL_GAP_MIN_MS = 12 * HOUR_MS;
export const LEVEL_GAP_MIN_KM = 10;
/** A stop this long is where the truck spends the night. */
const BASE_STOP_MIN_MS = 4 * HOUR_MS;
/** A refuel stop belongs to a sustained rise that starts up to this long after it. */
const RISE_LEAD_MS = HOUR_MS;
const MAX_GAPS = 10;

export type MovementReading =
  | 'refuel'
  | 'no_deviation'
  | 'level_rise'
  | 'not_evaluated'
  | 'deviation';

export type MovementReason =
  /** The level rises at the stop and stays up while driving. */
  | 'refuel'
  /** Under `LOW_LEVEL_PCT` the reading swings. */
  | 'low_level'
  /** The level rose at the stop and there is no reading while driving afterwards. */
  | 'rise_without_reading_after'
  /** The level rose at the stop and came back down while driving. */
  | 'rise_not_held'
  /** The reading was still settling after a rise. */
  | 'settling'
  /** A small rise at a stop. */
  | 'small_rise'
  /** The level comes back when the truck drives again. */
  | 'recovers'
  /** A drop of the threshold or more that does not come back. */
  | 'not_recovered';

export interface Movement {
  startMs: number;
  endMs: number;
  lat: number;
  lng: number;
  levelStartPct: number;
  levelEndPct: number;
  /** `levelEndPct − levelStartPct`: negative when the level went down. */
  changePts: number;
  levelAfterPct: number | null;
  reading: MovementReading;
  reason: MovementReason;
  /** For `settling`: when the rise it was settling from started. */
  settlingSinceMs: number | null;
  /** For `deviation`: what the balance says of it. */
  deviationStatus: DeviationStatus | null;
  /** Index in `PeriodReport.places`. */
  place: number;
}

export type PlaceKind = 'base' | 'refuel' | 'other';

export interface Place {
  lat: number;
  lng: number;
  kind: PlaceKind;
  /** Movements of the report at this place. */
  movements: number;
}

export interface LevelGap {
  startMs: number;
  endMs: number;
  km: number;
}

export interface PeriodSummary {
  km: number;
  daysWithReport: number;
  daysWithLevel: number;
  stopsDetected: number;
  stopsEvaluated: number;
  /** A drop of this many points that does not recover is a candidate. */
  thresholdPts: number;
  /** Points the level went down in its sustained drops while driving, and the km of those drops. */
  levelDropPts: number;
  levelDropKm: number;
  /** Stretches driven without a level reading. Empty for a truck that never sends the level. */
  gaps: LevelGap[];
}

export interface LevelSeries {
  /** Start of the first window. */
  startMs: number;
  stepMs: number;
  /** Median level of each window; null without readings. */
  values: (number | null)[];
}

export interface PeriodReport {
  summary: PeriodSummary;
  movements: Movement[];
  levelSeries: LevelSeries;
  places: Place[];
}

export interface PeriodReportOptions {
  /** IANA zone the days are counted in. */
  timeZone: string;
  /**
   * The points and the stops before this instant are context only, as in
   * `analyzeFuel`: they tell whether a stop follows a refuel, and the report
   * counts and lists from here on. Default: everything is reported.
   */
  reportFromMs?: number | undefined;
}

function dayKey(format: Intl.DateTimeFormat, tMs: number): string {
  return format.format(tMs);
}

function near(a: { lat: number; lng: number }, b: { lat: number; lng: number }): boolean {
  return distanceM(a.lat, a.lng, b.lat, b.lng) < PLACE_RADIUS_M;
}

function levelSeries(points: readonly FuelPoint[]): LevelSeries {
  const byWindow = new Map<number, number[]>();
  for (const p of points) {
    if (p.levelPct == null) {
      continue;
    }
    const key = Math.floor(p.tMs / WINDOW_MS);
    const values = byWindow.get(key);
    if (values) {
      values.push(p.levelPct);
    } else {
      byWindow.set(key, [p.levelPct]);
    }
  }
  if (byWindow.size === 0) {
    return { startMs: 0, stepMs: WINDOW_MS, values: [] };
  }
  const keys = [...byWindow.keys()];
  const first = Math.min(...keys);
  const last = Math.max(...keys);
  const values: (number | null)[] = [];
  for (let key = first; key <= last; key++) {
    const m = median(byWindow.get(key) ?? []);
    values.push(m != null ? Math.round(m * 10) / 10 : null);
  }
  return { startMs: first * WINDOW_MS, stepMs: WINDOW_MS, values };
}

function levelGaps(points: readonly FuelPoint[]): LevelGap[] {
  const gaps: LevelGap[] = [];
  const first = points[0];
  if (!first || !points.some((p) => p.levelPct != null)) {
    return gaps;
  }
  let fromMs = first.tMs;
  const close = (toMs: number) => {
    if (toMs - fromMs < LEVEL_GAP_MIN_MS) {
      return;
    }
    const km = measureSpan(points, fromMs, toMs).km;
    if (km >= LEVEL_GAP_MIN_KM) {
      gaps.push({ startMs: fromMs, endMs: toMs, km });
    }
  };
  for (const p of points) {
    if (p.levelPct != null) {
      close(p.tMs);
      fromMs = p.tMs;
    }
  }
  close((points[points.length - 1] as FuelPoint).tMs);
  return gaps.sort((a, b) => b.km - a.km).slice(0, MAX_GAPS);
}

/** Where the truck adds up the most time in long stops. */
function baseOf(stops: readonly Stop[]): { lat: number; lng: number } | null {
  const groups: { lat: number; lng: number; ms: number }[] = [];
  for (const s of stops) {
    const ms = s.endMs - s.startMs;
    if (ms < BASE_STOP_MIN_MS) {
      continue;
    }
    const group = groups.find((g) => near(g, s));
    if (group) {
      group.ms += ms;
    } else {
      groups.push({ lat: s.lat, lng: s.lng, ms });
    }
  }
  let best: (typeof groups)[number] | null = null;
  for (const g of groups) {
    if (!best || g.ms > best.ms) {
      best = g;
    }
  }
  return best;
}

export function periodReport(
  context: readonly FuelPoint[],
  analysis: FuelAnalysis,
  opts: PeriodReportOptions,
): PeriodReport {
  const thresholdPts = candidateThresholdPts(analysis.calibration.stopNoisePts);
  const reportFromMs = opts.reportFromMs;
  const allStops = analysis.stops;
  const points = reportFromMs != null ? context.filter((p) => p.tMs >= reportFromMs) : context;
  const stops = reportFromMs != null ? allStops.filter((s) => s.startMs >= reportFromMs) : allStops;
  // With the context: a rise or a refuel before the report still explains a stop of it.
  const consumption = levelConsumption(context);
  const reportedConsumption = reportFromMs != null ? levelConsumption(points) : consumption;
  const refuelStops = settlingStops(allStops);

  const inSustainedRise = (s: Stop) =>
    consumption.rises.some((r) => s.startMs >= r.startMs - RISE_LEAD_MS && s.endMs <= r.endMs);
  const settlingFrom = (s: Stop) =>
    refuelStops.find(
      (r) =>
        s.startMs > r.endMs &&
        s.startMs - r.endMs <
          (r.levelEndPct < FULL_TANK_PCT ? SETTLE_AFTER_PARTIAL_MS : SETTLE_AFTER_FULL_MS),
    );
  const deviationOf = (s: Stop) =>
    analysis.deviations.find((d) => d.startMs === s.startMs && d.endMs === s.endMs);

  const classify = (
    s: Stop,
  ): Pick<Movement, 'reading' | 'reason' | 'settlingSinceMs' | 'deviationStatus'> => {
    const plain = (reading: MovementReading, reason: MovementReason) => ({
      reading,
      reason,
      settlingSinceMs: null,
      deviationStatus: null,
    });
    const low = Math.min(s.levelStartPct, s.levelEndPct) < LOW_LEVEL_PCT;
    if (s.kind === 'refuel' || s.riseNotSustained) {
      if (s.kind === 'refuel' && inSustainedRise(s)) {
        return plain('refuel', 'refuel');
      }
      if (low) {
        return plain('not_evaluated', 'low_level');
      }
      return plain(
        'level_rise',
        s.levelAfterPct == null ? 'rise_without_reading_after' : 'rise_not_held',
      );
    }
    if (low) {
      return plain('not_evaluated', 'low_level');
    }
    const rise = settlingFrom(s);
    if (rise) {
      return { ...plain('not_evaluated', 'settling'), settlingSinceMs: rise.startMs };
    }
    if (s.dropPts < 0) {
      return plain('no_deviation', 'small_rise');
    }
    const deviation = deviationOf(s);
    if (!deviation) {
      return plain('no_deviation', 'recovers');
    }
    return { ...plain('deviation', 'not_recovered'), deviationStatus: deviation.status };
  };

  const base = baseOf(stops);
  const places: Place[] = [];
  const movements: Movement[] = [];
  for (const s of stops) {
    if (s.kind !== 'refuel' && !s.riseNotSustained && Math.abs(s.dropPts) < thresholdPts) {
      continue;
    }
    const read = classify(s);
    let place = places.findIndex((p) => near(p, s));
    if (place < 0) {
      place = places.length;
      places.push({ lat: s.lat, lng: s.lng, kind: 'other', movements: 0 });
    }
    const at = places[place] as Place;
    at.movements += 1;
    if (read.reading === 'refuel') {
      at.kind = 'refuel';
    }
    movements.push({
      startMs: s.startMs,
      endMs: s.endMs,
      lat: s.lat,
      lng: s.lng,
      levelStartPct: s.levelStartPct,
      levelEndPct: s.levelEndPct,
      changePts: s.levelEndPct - s.levelStartPct,
      levelAfterPct: s.levelAfterPct,
      ...read,
      place,
    });
  }
  if (base) {
    const atBase = places.find((p) => p.kind === 'other' && near(p, base));
    if (atBase) {
      atBase.kind = 'base';
    }
  }

  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: opts.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const daysWithReport = new Set<string>();
  const daysWithLevel = new Set<string>();
  for (const p of points) {
    const key = dayKey(day, p.tMs);
    daysWithReport.add(key);
    if (p.levelPct != null) {
      daysWithLevel.add(key);
    }
  }
  const first = points[0];
  const last = points[points.length - 1];

  return {
    summary: {
      km: first && last ? measureSpan(points, first.tMs, last.tMs).km : 0,
      daysWithReport: daysWithReport.size,
      daysWithLevel: daysWithLevel.size,
      stopsDetected: stops.length,
      stopsEvaluated: analysis.stopBalance.stops + analysis.deviations.length,
      thresholdPts,
      levelDropPts: reportedConsumption.dropPts,
      levelDropKm: reportedConsumption.km,
      gaps: levelGaps(points),
    },
    movements,
    levelSeries: levelSeries(points),
    places,
  };
}
