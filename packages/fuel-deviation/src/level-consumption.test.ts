import { describe, expect, it } from 'vitest';
import { levelConsumption } from './level-consumption.js';
import { SeriesBuilder } from './series.fixture.js';
import type { FuelPoint } from './types.js';

const LPP = 5.6;

function truck(startLiters = 500): SeriesBuilder {
  return new SeriesBuilder({ capacityL: 560, startLiters });
}

/**
 * A series with one level per 30-minute window (five moving readings each), to
 * state exactly what the sensor said. `'gap'` is 14 days without data.
 */
function fromWindows(levels: ReadonlyArray<number | 'gap'>): FuelPoint[] {
  const points: FuelPoint[] = [];
  let tMs = Date.UTC(2026, 9, 28, 12);
  let lng = -70.6;
  for (const level of levels) {
    if (level === 'gap') {
      tMs += 14 * 24 * 3_600_000;
      continue;
    }
    for (let i = 0; i < 5; i++) {
      lng += 0.05;
      points.push({
        tMs: tMs + i * 5 * 60_000,
        lat: -33.45,
        lng,
        speedKmh: 60,
        levelPct: level,
        engineFuelL: null,
      });
    }
    tMs += 30 * 60_000;
  }
  return points;
}

/** Litres the engine burned between the first and last point, from the counter. */
function burned(points: readonly FuelPoint[]): number {
  const c = points.filter((p) => p.engineFuelL != null).map((p) => p.engineFuelL as number);
  return (c.at(-1) ?? 0) - (c[0] ?? 0);
}

/** Three working days: drive 8 h (32 L/h), then a full refuel overnight. */
function workingDays(s: SeriesBuilder, days: number, noise?: (i: number) => number): SeriesBuilder {
  for (let d = 0; d < days; d++) {
    s.drive(240, 70, 32, noise).stop(30).drive(240, 70, 32, noise);
    s.refuel(560, { stopMin: 20 });
  }
  return s.drive(240, 70, 32, noise);
}

describe('levelConsumption', () => {
  it('an honest truck: litres from the level match what the engine burned', () => {
    const s = workingDays(truck(), 3);
    const c = levelConsumption(s.points);
    const liters = c.dropPts * LPP;
    expect(c.refuels).toBe(3);
    // The hours right after each refuel are not counted (the sensor is settling),
    // so the total is below what the engine burned in the whole series.
    expect(liters / burned(s.points)).toBeGreaterThan(0.7);
    expect(liters / burned(s.points)).toBeLessThan(1.05);
    expect(c.engineL).not.toBeNull();
    expect(liters / (c.engineL ?? 1)).toBeGreaterThan(0.95);
    expect(liters / (c.engineL ?? 1)).toBeLessThan(1.05);
  });

  it('sensor noise up and down while driving does not inflate the litres', () => {
    const noise = (i: number) => [3, -3, 2, -2, 0, 4, -4][i % 7] ?? 0;
    const s = workingDays(truck(), 3, noise);
    const c = levelConsumption(s.points);
    const ratio = (c.dropPts * LPP) / (c.engineL ?? 1);
    expect(ratio).toBeGreaterThan(0.92);
    expect(ratio).toBeLessThan(1.08);
  });

  it('a rise while parked that goes back when moving is neither a refuel nor consumption', () => {
    const parkedHigh = Array.from({ length: 45 }, () => 15);
    const plain = truck().drive(240, 70, 32).stop(45).drive(240, 70, 32);
    const jumpy = truck().drive(240, 70, 32).stop(45, { noise: parkedHigh }).drive(240, 70, 32);
    const a = levelConsumption(plain.points);
    const b = levelConsumption(jumpy.points);
    expect(b.refuels).toBe(0);
    expect(b.dropPts).toBeCloseTo(a.dropPts, 5);
  });

  it('a partial refuel that reads high for two hours does not count the overshoot as burned', () => {
    const s = truck(400).drive(300, 70, 32);
    s.refuel(150, { stopMin: 6, settleHighPts: 20, settleMin: 120 }).drive(480, 70, 32);
    const c = levelConsumption(s.points);
    const ratio = (c.dropPts * LPP) / (c.engineL ?? 1);
    expect(c.refuels).toBe(1);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('a refuel inside a data gap is still a refuel, and the gap adds no km', () => {
    const s = truck(400).drive(300, 70, 32);
    const before = levelConsumption(s.points).km;
    s.gap(600);
    const gapped = new SeriesBuilder({ capacityL: 560, startLiters: 560, startMs: s.nowMs });
    gapped.drive(300, 70, 32);
    const points = [...s.points, ...gapped.points.map((p) => ({ ...p, lng: (p.lng ?? 0) + 3 }))];
    const c = levelConsumption(points);
    expect(c.refuels).toBe(1);
    expect(c.legs).toHaveLength(2);
    // The second drop starts once the level settled; the 333 km jump across the
    // gap is never counted.
    expect(c.km).toBeGreaterThan(before * 1.3);
    expect(c.km).toBeLessThan(before * 2.05);
  });

  it('a second refuel inside the settling window does not lift the top of the drop', () => {
    // JWTH77, 13-nov: 34 → 45, back to 30 and then a fill to 100. The settled
    // level of the first rise is not the 100 of the next one.
    const points = fromWindows([50, 50, 42, 34, 45, 30, 100, 100, 100, 100, 100, 92, 84, 76]);
    const c = levelConsumption(points);
    expect(c.rises.length).toBeGreaterThanOrEqual(1);
    expect(c.rises.every((r) => r.settledPct <= r.peakPct)).toBe(true);
    // 50 → 34 is 16 points and 100 → 76 is at most 24: never the 70 of the fill.
    expect(c.legs.every((leg) => leg.dropPts <= 26)).toBe(true);
  });

  it('a data gap after a refuel does not borrow the level from days later', () => {
    // JLKT54, 28-oct: 2 → 42, three windows going down, and no data for 14 days.
    const points = fromWindows([60, 60, 40, 20, 42, 38, 34, 'gap', 99, 99, 99, 99, 99, 91, 83, 75]);
    const c = levelConsumption(points);
    expect(c.rises.every((r) => r.settledPct <= r.peakPct)).toBe(true);
    const first = c.rises[0];
    expect(first?.peakPct).toBe(42);
    expect(first?.settledPct ?? 0).toBeLessThanOrEqual(42);
    // No drop is measured across the 14 days without data. The load made in
    // the gap is still a rise, a long one: the calibration leaves it out.
    expect(c.legs.every((leg) => leg.endMs - leg.startMs < 12 * 3_600_000)).toBe(true);
    expect(c.rises.at(-1)?.peakPct).toBe(99);
    expect((c.rises.at(-1)?.endMs ?? 0) - (c.rises.at(-1)?.startMs ?? 0)).toBeGreaterThan(
      13 * 24 * 3_600_000,
    );
    expect(c.legs.every((leg) => leg.dropPts <= 45)).toBe(true);
  });

  it('km and engine litres are those inside the drops only', () => {
    const s = truck().drive(300, 60, 30);
    const c = levelConsumption(s.points);
    expect(c.legs).toHaveLength(1);
    const leg = c.legs[0];
    expect(leg?.km ?? 0).toBeGreaterThan(200);
    expect(leg?.km ?? 0).toBeLessThanOrEqual(300);
    expect(c.km).toBeCloseTo(leg?.km ?? 0, 5);
    expect(c.dropPts).toBeCloseTo(leg?.dropPts ?? 0, 5);
  });

  it('a level that never moves 8 points gives no drops', () => {
    const s = truck().drive(60, 60, 20);
    expect(levelConsumption(s.points)).toMatchObject({ legs: [], dropPts: 0, km: 0, refuels: 0 });
  });

  it('without level readings, or without movement, there is nothing to measure', () => {
    const noLevel = new SeriesBuilder({ capacityL: 560, startLiters: 500, withLevel: false });
    expect(levelConsumption(noLevel.drive(600, 70, 32).points).legs).toEqual([]);
    expect(levelConsumption(truck().stop(600, { extractL: 200 }).points).legs).toEqual([]);
    expect(levelConsumption([]).legs).toEqual([]);
  });

  it('without the engine counter, engineL is null', () => {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 500, withEngineCounter: false });
    const c = levelConsumption(s.drive(300, 60, 30).points);
    expect(c.legs).toHaveLength(1);
    expect(c.engineL).toBeNull();
    expect(c.legs[0]?.engineL).toBeNull();
  });
});
