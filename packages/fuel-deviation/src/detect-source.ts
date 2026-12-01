/**
 * What fuel data a truck's device sends (`.specs/fuente-combustible-por-datos`).
 * Counts over the analysis window, read with one aggregate query per truck.
 */
export interface SourceCensus {
  /** Telemetry points in the window. */
  points: number;
  /** Points carrying AVL 83 (engine fuel counter). */
  counterPoints: number;
  /** Last point carrying AVL 83. */
  counterLastMs: number | null;
  /** How much AVL 83 advanced in the window, in litres (max − min). */
  counterAdvanceL: number | null;
  /** Points carrying AVL 89 (level in %). */
  levelPoints: number;
  /** Last point carrying AVL 89. */
  levelLastMs: number | null;
  /** Distinct AVL 89 values in the window. */
  levelDistinct: number;
}

export type DetectedFuelSource = 'counter_and_level' | 'counter' | 'level' | 'none';

export interface FuelSourceDetection {
  source: DetectedFuelSource;
  counter: boolean;
  level: boolean;
  /** Share of the window's points carrying AVL 83, 0–1. */
  counterShare: number;
  /** Share of the window's points carrying AVL 89, 0–1. */
  levelShare: number;
}

/** D5: a source counts when it is in at least this share of the points. */
export const SOURCE_SHARE_MIN = 0.2;
/** D5: and its last reading is this recent. */
export const SOURCE_RECENT_MS = 7 * 86_400_000;
/** D5: a counter that does not advance is not measuring (a counter stuck at 0). */
export const COUNTER_ADVANCE_MIN_L = 10;
/** D5: a level that takes fewer values is a stuck sensor. */
export const LEVEL_DISTINCT_MIN = 10;

function share(part: number, total: number): number {
  return total > 0 ? part / total : 0;
}

function recent(lastMs: number | null, nowMs: number): boolean {
  return lastMs != null && nowMs - lastMs <= SOURCE_RECENT_MS;
}

export function detectFuelSource(census: SourceCensus, nowMs: number): FuelSourceDetection {
  const counterShare = share(census.counterPoints, census.points);
  const levelShare = share(census.levelPoints, census.points);
  const counter =
    counterShare >= SOURCE_SHARE_MIN &&
    recent(census.counterLastMs, nowMs) &&
    census.counterAdvanceL != null &&
    census.counterAdvanceL >= COUNTER_ADVANCE_MIN_L;
  const level =
    levelShare >= SOURCE_SHARE_MIN &&
    recent(census.levelLastMs, nowMs) &&
    census.levelDistinct >= LEVEL_DISTINCT_MIN;
  const source: DetectedFuelSource =
    counter && level ? 'counter_and_level' : counter ? 'counter' : level ? 'level' : 'none';
  return { source, counter, level, counterShare, levelShare };
}
