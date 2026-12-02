/**
 * What fuel data a truck's device sends now (`.specs/combustible-claro`).
 *
 * The share is measured over the truck's latest readings while moving, so a
 * parked truck keeps its state and a newly configured device is detected
 * within an hour of driving. The month only guards against a counter stuck
 * at 0 and a stuck level sensor.
 */
export interface SourceCensus {
  /** Readings in the recent window: the latest `RECENT_READINGS` while moving. */
  recentReadings: number;
  /** False when the truck did not move in the month and the window is its latest readings. */
  recentWhileMoving: boolean;
  /** Recent readings carrying AVL 83 (engine fuel counter). */
  recentCounterReadings: number;
  /** Recent readings carrying AVL 89 (level in %). */
  recentLevelReadings: number;
  /** Last reading carrying AVL 83 in the month. */
  counterLastMs: number | null;
  /** How much AVL 83 advanced in the month, in litres (max − min). */
  counterAdvanceL: number | null;
  /** Last reading carrying AVL 89 in the month. */
  levelLastMs: number | null;
  /** Distinct AVL 89 values in the month. */
  levelDistinct: number;
}

export type DetectedFuelSource = 'counter_and_level' | 'counter' | 'level' | 'none';

export interface FuelSourceDetection {
  source: DetectedFuelSource;
  counter: boolean;
  level: boolean;
  /** Share of the recent readings carrying AVL 83, 0–1. */
  counterShare: number;
  /** Share of the recent readings carrying AVL 89, 0–1. */
  levelShare: number;
}

/** The recent window: this many readings while moving (2 to 4 hours of driving). */
export const RECENT_READINGS = 500;
/** A reading counts as moving above this speed. */
export const MOVING_SPEED_KMH = 5;
/** A source counts when it is in at least this share of the recent readings. */
export const SOURCE_SHARE_MIN = 0.2;
/** A counter that does not advance in the month is not measuring (a counter stuck at 0). */
export const COUNTER_ADVANCE_MIN_L = 10;
/** A level that takes fewer values in the month is a stuck sensor. */
export const LEVEL_DISTINCT_MIN = 10;

function share(part: number, total: number): number {
  return total > 0 ? part / total : 0;
}

function counterMoved(census: SourceCensus): boolean {
  return census.counterAdvanceL != null && census.counterAdvanceL >= COUNTER_ADVANCE_MIN_L;
}

function levelMoved(census: SourceCensus): boolean {
  return census.levelDistinct >= LEVEL_DISTINCT_MIN;
}

export function detectFuelSource(census: SourceCensus): FuelSourceDetection {
  const counterShare = share(census.recentCounterReadings, census.recentReadings);
  const levelShare = share(census.recentLevelReadings, census.recentReadings);
  const counter = counterShare >= SOURCE_SHARE_MIN && counterMoved(census);
  const level = levelShare >= SOURCE_SHARE_MIN && levelMoved(census);
  const source: DetectedFuelSource =
    counter && level ? 'counter_and_level' : counter ? 'counter' : level ? 'level' : 'none';
  return { source, counter, level, counterShare, levelShare };
}

/**
 * When a truck that measured fuel in the month stopped sending it: the latest
 * reading of what it no longer sends. Null while it still sends something, or
 * if it never sent usable fuel data in the month.
 */
export function stoppedSendingAtMs(
  census: SourceCensus,
  detection: FuelSourceDetection,
): number | null {
  if (detection.source !== 'none') {
    return null;
  }
  const lost = [
    counterMoved(census) ? census.counterLastMs : null,
    levelMoved(census) ? census.levelLastMs : null,
  ].filter((ms): ms is number => ms != null);
  return lost.length > 0 ? Math.max(...lost) : null;
}
