import { distanceM, median } from './stats.js';
import type { FuelPoint } from './types.js';

/**
 * Fuel burned according to the level sensor alone (AVL 89), for trucks without
 * the engine counter. Summing per-trip drops inflates the result: the sensor
 * swings both ways and only the downward swings get counted (KFKW23 +42 %
 * against its own counter). This sums the sustained drops of the level while
 * moving instead, so the swings cancel inside each drop.
 */

const MINUTE_MS = 60_000;
/** The level series is the median per window of this length. */
export const WINDOW_MS = 30 * MINUTE_MS;
/** Only readings at this speed or more: parked, some sensors rise on their own. */
export const MOVING_MIN_KMH = 20;
export const WINDOW_MIN_READINGS = 3;
/** A rise or a drop smaller than this between pivots is sensor noise. */
export const PIVOT_HYSTERESIS_PTS = 8;
/**
 * After a refuel the sensor reads high for hours. The top of a drop is the
 * median of this many windows starting at the peak, and the drop starts
 * counting at the middle one.
 */
export const SETTLE_WINDOWS = 9;
/** Consecutive points further apart than this are a data gap: no km counted. */
const MAX_STEP_MS = 10 * MINUTE_MS;
const MAX_PLAUSIBLE_KMH = 150;

export interface ConsumptionLeg {
  startMs: number;
  endMs: number;
  /** Level points the tank went down in this sustained drop. */
  dropPts: number;
  /** Km driven between `startMs` and `endMs`. */
  km: number;
  /** Litres the engine burned in the same span. Null without AVL 83. */
  engineL: number | null;
}

export interface LevelConsumption {
  legs: ConsumptionLeg[];
  /** Sustained rises: refuels seen in the level, wherever they happened. */
  refuels: number;
  dropPts: number;
  km: number;
  /** Null unless every leg has engine litres. */
  engineL: number | null;
}

export interface LevelConsumptionOptions {
  settleWindows?: number;
  hysteresisPts?: number;
}

interface Window {
  startMs: number;
  endMs: number;
  level: number;
}

function movingWindows(points: readonly FuelPoint[]): Window[] {
  const windows: Window[] = [];
  let key: number | null = null;
  let levels: number[] = [];
  let startMs = 0;
  let endMs = 0;
  const close = () => {
    const level = median(levels);
    if (levels.length >= WINDOW_MIN_READINGS && level != null) {
      windows.push({ startMs, endMs, level });
    }
  };
  for (const p of points) {
    if (p.levelPct == null || p.speedKmh == null || p.speedKmh < MOVING_MIN_KMH) {
      continue;
    }
    const k = Math.floor(p.tMs / WINDOW_MS);
    if (k !== key) {
      close();
      key = k;
      levels = [];
      startMs = p.tMs;
    }
    levels.push(p.levelPct);
    endMs = p.tMs;
  }
  close();
  return windows;
}

function hasFix(p: FuelPoint): p is FuelPoint & { lat: number; lng: number } {
  return p.lat != null && p.lng != null && !(p.lat === 0 && p.lng === 0);
}

/** Km and engine litres between two instants, from the raw points. */
function measureSpan(
  points: readonly FuelPoint[],
  startMs: number,
  endMs: number,
): { km: number; engineL: number | null } {
  let km = 0;
  let previous: (FuelPoint & { lat: number; lng: number }) | null = null;
  let firstEngine: number | null = null;
  let lastEngine: number | null = null;
  for (const p of points) {
    if (p.tMs < startMs) {
      continue;
    }
    if (p.tMs > endMs) {
      break;
    }
    if (p.engineFuelL != null) {
      firstEngine ??= p.engineFuelL;
      lastEngine = p.engineFuelL;
    }
    if (!hasFix(p)) {
      continue;
    }
    if (previous) {
      const dtMs = p.tMs - previous.tMs;
      const stepKm = distanceM(previous.lat, previous.lng, p.lat, p.lng) / 1000;
      const plausible = dtMs > 0 && stepKm / (dtMs / 3_600_000) <= MAX_PLAUSIBLE_KMH;
      if (dtMs <= MAX_STEP_MS && plausible) {
        km += stepKm;
      }
    }
    previous = p;
  }
  const engineL =
    firstEngine != null && lastEngine != null && lastEngine >= firstEngine
      ? lastEngine - firstEngine
      : null;
  return { km, engineL };
}

/** `points` must be one truck's, sorted by `tMs`. */
export function levelConsumption(
  points: readonly FuelPoint[],
  opts: LevelConsumptionOptions = {},
): LevelConsumption {
  const settle = opts.settleWindows ?? SETTLE_WINDOWS;
  const h = opts.hysteresisPts ?? PIVOT_HYSTERESIS_PTS;
  const windows = movingWindows(points);
  const legs: ConsumptionLeg[] = [];
  let refuels = 0;

  const addLeg = (topLevel: number, topIndex: number, lowIndex: number) => {
    const top = windows[topIndex];
    const low = windows[lowIndex];
    if (!top || !low) {
      return;
    }
    // A window's level is its median, so it belongs to the middle of the window.
    const startMs = (top.startMs + top.endMs) / 2;
    const endMs = (low.startMs + low.endMs) / 2;
    if (endMs <= startMs) {
      return;
    }
    const dropPts = topLevel - low.level;
    if (dropPts <= 0) {
      return;
    }
    legs.push({ startMs, endMs, dropPts, ...measureSpan(points, startMs, endMs) });
  };

  const first = windows[0];
  if (first) {
    let trend: 'up' | 'down' | null = null;
    // Where the current drop starts, and the level it starts from.
    let topLevel = first.level;
    let topIndex = 0;
    let extreme = first.level;
    let extremeIndex = 0;
    for (let i = 1; i < windows.length; i++) {
      const level = (windows[i] as Window).level;
      if (trend === null) {
        if (level >= topLevel + h) {
          trend = 'up';
          extreme = level;
          extremeIndex = i;
        } else if (level <= topLevel - h) {
          trend = 'down';
          extreme = level;
          extremeIndex = i;
        }
      } else if (trend === 'up') {
        if (level > extreme) {
          extreme = level;
          extremeIndex = i;
        } else if (level <= extreme - h) {
          // The rise is over: a refuel. The drop starts from the settled level.
          refuels += 1;
          // The settled level is the median of the windows after the peak, and
          // it belongs to the middle one: the drop is measured from there.
          const after = windows.slice(extremeIndex, extremeIndex + settle);
          topLevel = median(after.map((w) => w.level)) ?? extreme;
          topIndex = extremeIndex + Math.floor((after.length - 1) / 2);
          trend = 'down';
          extreme = level;
          extremeIndex = i;
        }
      } else if (level < extreme) {
        extreme = level;
        extremeIndex = i;
      } else if (level >= extreme + h) {
        addLeg(topLevel, topIndex, extremeIndex);
        trend = 'up';
        extreme = level;
        extremeIndex = i;
      }
    }
    if (trend === 'down') {
      addLeg(topLevel, topIndex, extremeIndex);
    } else if (trend === 'up') {
      refuels += 1;
    }
  }

  const engineL = legs.every((leg) => leg.engineL != null)
    ? legs.reduce((sum, leg) => sum + (leg.engineL ?? 0), 0)
    : null;
  return {
    legs,
    refuels,
    dropPts: legs.reduce((sum, leg) => sum + leg.dropPts, 0),
    km: legs.reduce((sum, leg) => sum + leg.km, 0),
    engineL: legs.length > 0 ? engineL : null,
  };
}
