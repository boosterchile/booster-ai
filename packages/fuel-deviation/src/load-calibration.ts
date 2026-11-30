import type { LevelConsumption, LevelRise } from './level-consumption.js';
import { median } from './stats.js';
import type { RefuelRecord } from './types.js';

/**
 * Litres per level point from the loads the company registered, for trucks
 * without the engine counter: litres of each load against how much the tank
 * rose. The rise is the one `levelConsumption` saw (level while moving, settled
 * after the refuel), plus what the truck burned between the low and the
 * settled reading, estimated with its own points per km.
 */

const HOUR_MS = 3_600_000;
/** The time the company writes down is approximate. */
export const LOAD_MATCH_MS = 6 * HOUR_MS;
export const LOAD_MIN_RISE_PTS = 10;
export const LOADS_MIN = 3;
/**
 * A rise that reaches this level filled the tank to the top of the gauge. The
 * tank holds fuel above what the sensor shows, so the litres loaded are more
 * than the rise: KFKW23 calibrated with its full fills came out +15 % against
 * its own engine counter. Those loads are left out.
 */
export const LOAD_FULL_TANK_PCT = 95;
/**
 * A rise longer than this spans days without data (JLKT54: 14 days): what the
 * truck burned or loaded in between is unknown. A weekend parked still fits.
 */
export const LOAD_MAX_RISE_MS = 48 * HOUR_MS;
/** Outside this a "litres per point" is a typo or a load that never reached the tank. */
const PLAUSIBLE_LPP_MIN = 1;
const PLAUSIBLE_LPP_MAX = 30;

export interface LoadCalibration {
  litersPerPoint: number;
  /** Rises with registered litres that were usable. */
  loads: number;
}

/** How far a record is from a rise: 0 inside it, the gap to its nearer end outside. */
function distanceMs(rise: LevelRise, tMs: number): number {
  if (tMs < rise.startMs) {
    return rise.startMs - tMs;
  }
  return tMs > rise.endMs ? tMs - rise.endMs : 0;
}

export function litersPerPointFromLoads(
  consumption: LevelConsumption,
  records: readonly RefuelRecord[],
  opts: { fullTankPct?: number } = {},
): LoadCalibration | null {
  const fullTankPct = opts.fullTankPct ?? LOAD_FULL_TANK_PCT;
  const litersByRise = new Map<number, number>();
  for (const record of records) {
    let best = -1;
    let bestDistance = LOAD_MATCH_MS;
    consumption.rises.forEach((rise, index) => {
      const d = distanceMs(rise, record.tMs);
      if (d <= bestDistance && (best === -1 || d < bestDistance)) {
        best = index;
        bestDistance = d;
      }
    });
    if (best >= 0) {
      litersByRise.set(best, (litersByRise.get(best) ?? 0) + record.liters);
    }
  }

  // Points the level drops per km, from the truck's own sustained drops.
  const ptsPerKm = consumption.km > 0 ? consumption.dropPts / consumption.km : 0;
  const ratios: number[] = [];
  for (const [index, liters] of litersByRise) {
    const rise = consumption.rises[index] as LevelRise;
    if (rise.peakPct >= fullTankPct || rise.endMs - rise.startMs > LOAD_MAX_RISE_MS) {
      continue;
    }
    const risePts = rise.settledPct - rise.lowPct + ptsPerKm * rise.km;
    if (risePts < LOAD_MIN_RISE_PTS) {
      continue;
    }
    const lpp = liters / risePts;
    if (lpp >= PLAUSIBLE_LPP_MIN && lpp <= PLAUSIBLE_LPP_MAX) {
      ratios.push(lpp);
    }
  }
  const lpp = median(ratios);
  if (ratios.length < LOADS_MIN || lpp == null) {
    return null;
  }
  return { litersPerPoint: lpp, loads: ratios.length };
}
