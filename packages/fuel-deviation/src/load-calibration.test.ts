import { describe, expect, it } from 'vitest';
import { analyzeFuel } from './analyze-fuel.js';
import { levelConsumption } from './level-consumption.js';
import { litersPerPointFromLoads } from './load-calibration.js';
import { SeriesBuilder } from './series.fixture.js';
import type { RefuelRecord } from './types.js';

const MIN = 60_000;
/** The tank really holds 560 L: 5.6 L per level point. */
const TRUE_LPP = 5.6;

function truck(opts: { engine?: boolean } = {}): SeriesBuilder {
  return new SeriesBuilder({
    capacityL: 560,
    // Low enough that the loads below never fill the tank to the top.
    startLiters: 400,
    withEngineCounter: opts.engine ?? false,
  });
}

/**
 * Days of work with one registered load each: drive, load `liters`, drive on.
 * `timeErrorMin` is how far off the time the company wrote down is.
 */
function days(
  s: SeriesBuilder,
  loads: readonly number[],
  opts: { timeErrorMin?: number; settleHighPts?: number } = {},
): RefuelRecord[] {
  const records: RefuelRecord[] = [];
  s.drive(300, 70, 32);
  for (const liters of loads) {
    records.push({ tMs: s.nowMs + 2 * MIN + (opts.timeErrorMin ?? 0) * MIN, liters });
    s.refuel(liters, {
      stopMin: 15,
      ...(opts.settleHighPts ? { settleHighPts: opts.settleHighPts, settleMin: 120 } : {}),
    });
    s.drive(420, 70, 32);
  }
  return records;
}

describe('levelConsumption: the rises it saw', () => {
  it('each refuel is a rise with its low, its settled level and the km in between', () => {
    const s = truck();
    days(s, [200, 200]);
    const c = levelConsumption(s.points);
    expect(c.rises).toHaveLength(2);
    const rise = c.rises[0];
    expect(rise?.settledPct ?? 0).toBeGreaterThan(rise?.lowPct ?? 0);
    expect(rise?.km ?? 0).toBeGreaterThan(50);
    expect(rise?.endMs ?? 0).toBeGreaterThan(rise?.startMs ?? 0);
  });
});

describe('litersPerPointFromLoads', () => {
  it('three registered loads give the litres per point of the tank', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    const cal = litersPerPointFromLoads(levelConsumption(s.points), records);
    expect(cal?.loads).toBeGreaterThanOrEqual(3);
    expect(cal?.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.92);
    expect(cal?.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.08);
  });

  it('without the correction for what was burned while settling it would read too high', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    const c = levelConsumption(s.points);
    const naive = c.rises
      .slice(0, 4)
      .map((r, i) => (records[i]?.liters ?? 0) / (r.settledPct - r.lowPct));
    const corrected = litersPerPointFromLoads(c, records)?.litersPerPoint ?? 0;
    expect(Math.min(...naive)).toBeGreaterThan(corrected * 1.1);
  });

  it('a time written down three hours off still finds its rise', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210], { timeErrorMin: 180 });
    const cal = litersPerPointFromLoads(levelConsumption(s.points), records);
    expect(cal?.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.92);
    expect(cal?.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.08);
  });

  it('a sensor that reads high after each load does not inflate the rise', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210], { settleHighPts: 20 });
    const cal = litersPerPointFromLoads(levelConsumption(s.points), records);
    expect(cal?.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.9);
    expect(cal?.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.1);
  });

  it('two loads registered for the same rise are added up', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    const split = records.flatMap((r) => [
      { tMs: r.tMs, liters: r.liters / 2 },
      { tMs: r.tMs + 5 * MIN, liters: r.liters / 2 },
    ]);
    const cal = litersPerPointFromLoads(levelConsumption(s.points), split);
    expect(cal?.loads).toBeGreaterThanOrEqual(3);
    expect(cal?.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.92);
    expect(cal?.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.08);
  });

  it('loads that fill the tank to the top are left out: the sensor cannot see above 100', () => {
    // KFKW23: calibrating with its full fills gave +15 % against its own counter.
    const s = truck();
    const records: RefuelRecord[] = [];
    s.drive(300, 70, 32);
    for (let i = 0; i < 4; i++) {
      records.push({ tMs: s.nowMs + 2 * MIN, liters: 300 });
      s.refuel(560, { stopMin: 15 }).drive(420, 70, 32);
    }
    const c = levelConsumption(s.points);
    expect(c.rises.every((r) => r.peakPct >= 95)).toBe(true);
    expect(litersPerPointFromLoads(c, records)).toBeNull();
    // Told to accept them (as the validation against the counter does), it uses them.
    expect(litersPerPointFromLoads(c, records, { fullTankPct: 101 })?.loads).toBeGreaterThanOrEqual(
      3,
    );
  });

  it('a rise that spans days without data is left out: what happened in between is unknown', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    const c = levelConsumption(s.points);
    const stretched = {
      ...c,
      rises: c.rises.map((r, i) =>
        i === 0 ? { ...r, startMs: r.startMs - 14 * 24 * 60 * MIN } : r,
      ),
    };
    expect(litersPerPointFromLoads(c, records)?.loads).toBe(4);
    expect(litersPerPointFromLoads(stretched, records)?.loads).toBe(3);
  });

  it('with fewer than three usable loads it does not calibrate', () => {
    const s = truck();
    const records = days(s, [200, 220]);
    expect(litersPerPointFromLoads(levelConsumption(s.points), records)).toBeNull();
    expect(litersPerPointFromLoads(levelConsumption(s.points), [])).toBeNull();
  });

  it('a load with no rise near it, or an absurd one, is left out', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    const lejos = { tMs: (s.points[0]?.tMs ?? 0) - 48 * 60 * MIN, liters: 300 };
    // 20 L written for a 200 L rise: 0.6 L per point is not a tank.
    const absurda = { tMs: records[0]?.tMs ?? 0, liters: 20 };
    const cal = litersPerPointFromLoads(levelConsumption(s.points), [
      lejos,
      absurda,
      ...records.slice(1),
    ]);
    expect(cal?.loads).toBe(3);
    expect(cal?.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.92);
    expect(cal?.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.08);
  });
});

describe('analyzeFuel: where the litres per point come from', () => {
  it('without engine counter, three registered loads calibrate the truck', () => {
    const s = truck();
    const records = days(s, [200, 220, 180, 210]);
    // Declared 760 L, like JLKT54: the loads say the tank is ~560 L.
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 760, records });
    expect(calibration.source).toBe('loads');
    expect(calibration.cycles).toBeGreaterThanOrEqual(3);
    expect(calibration.litersPerPoint ?? 0).toBeGreaterThan(TRUE_LPP * 0.92);
    expect(calibration.litersPerPoint ?? 0).toBeLessThan(TRUE_LPP * 1.08);
    expect(calibration.capacityMismatch).toBe(true);
    expect(calibration.impliedCapacityL ?? 0).toBeGreaterThan(500);
    expect(calibration.impliedCapacityL ?? 0).toBeLessThan(620);
  });

  it('without loads it keeps the declared capacity', () => {
    const s = truck();
    days(s, [200, 220, 180, 210]);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 760 });
    expect(calibration.source).toBe('declared');
    expect(calibration.litersPerPoint).toBe(7.6);
  });

  it('the engine counter wins over the registered loads', () => {
    const s = truck({ engine: true });
    const records: RefuelRecord[] = [];
    for (let c = 0; c < 5; c++) {
      records.push({ tMs: s.nowMs + 10 * MIN, liters: 999 });
      s.refuel(560, { stopMin: 20 });
      for (let leg = 0; leg < 8; leg++) {
        s.drive(90, 70, 32).stop(30);
      }
    }
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 560, records });
    expect(calibration.source).toBe('truck');
  });
});
