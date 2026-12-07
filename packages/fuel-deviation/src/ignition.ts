import { HOUR_MS, MINUTE_MS, medianLevel, pointsBetween } from './stops.js';
import type { FuelPoint, Stop } from './types.js';

/** The ignition is looked for from this long before the stop to this long after. */
export const IGNITION_AROUND_MS = 3 * HOUR_MS;
/** The level on each side of an ignition cut is the median of these minutes. */
export const IGNITION_EDGE_MS = 5 * MINUTE_MS;
/** The cuts are looked for from a little before the stop to a little after. */
const IGNITION_MARGIN_MS = 2 * MINUTE_MS;

export interface IgnitionCut {
  offMs: number;
  /** Null when the key was still off at the end of the stop. */
  onMs: number | null;
  levelBeforePct: number | null;
  levelAfterPct: number | null;
}

/**
 * `changes_with_ignition`: at least half of the drop happens across the
 * ignition cuts, where the level reading jumps on its own.
 * `drops_with_ignition_on`: the level drops with the key steady.
 * `unknown`: the truck does not send the key.
 */
export type IgnitionResult = 'changes_with_ignition' | 'drops_with_ignition_on' | 'unknown';

export interface IgnitionCheck {
  result: IgnitionResult;
  /** Points the level dropped across the ignition cuts. */
  dropAcrossCutsPts: number | null;
  cuts: IgnitionCut[];
}

function round1OrNull(v: number | null): number | null {
  return v != null ? Math.round(v * 10) / 10 : null;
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

/**
 * Whether the drop of a stop happens at its ignition cuts. One rule for the
 * evidence of the report and for the balance inside the stop.
 */
export function ignitionCheck(points: readonly FuelPoint[], stop: Stop): IgnitionCheck {
  const around = pointsBetween(
    points,
    stop.startMs - IGNITION_AROUND_MS,
    stop.endMs + IGNITION_AROUND_MS,
  );
  if (!around.some((p) => p.ignition != null)) {
    return { result: 'unknown', dropAcrossCutsPts: null, cuts: [] };
  }
  const cuts = ignitionCuts(around, stop);
  let dropAcrossCutsPts: number | null = null;
  for (const cut of cuts) {
    if (cut.levelBeforePct != null && cut.levelAfterPct != null) {
      dropAcrossCutsPts = (dropAcrossCutsPts ?? 0) + (cut.levelBeforePct - cut.levelAfterPct);
    }
  }
  return {
    result:
      dropAcrossCutsPts != null && dropAcrossCutsPts >= stop.dropPts / 2
        ? 'changes_with_ignition'
        : 'drops_with_ignition_on',
    dropAcrossCutsPts,
    cuts,
  };
}
