import { describe, expect, it } from 'vitest';
import { analyzeFuel } from './analyze-fuel.js';
import { levelOnlyTruckPoints } from './level-only-truck.fixture.js';
import { type Movement, periodReport } from './period-report.js';
import { SeriesBuilder, honestCycles } from './series.fixture.js';

const TZ = 'America/Santiago';

function count(movements: readonly Movement[], reading: Movement['reading']): number {
  return movements.filter((m) => m.reading === reading).length;
}

describe('periodReport: a month of a truck that only sends the level', () => {
  const points = levelOnlyTruckPoints();
  const analysis = analyzeFuel(points, { declaredCapacityL: 760, records: [] });
  const report = periodReport(points, analysis, { timeZone: TZ });

  it('evaluates 74 of the 106 stops and finds no deviation', () => {
    expect(report.summary.stopsDetected).toBe(106);
    expect(report.summary.stopsEvaluated).toBe(74);
    expect(report.summary.thresholdPts).toBe(5);
    expect(analysis.deviations).toHaveLength(0);
    expect(count(report.movements, 'deviation')).toBe(0);
  });

  it('lists the 13 stops where the level moved the threshold or more, each with its reading', () => {
    expect(report.movements).toHaveLength(13);
    expect(count(report.movements, 'refuel')).toBe(2);
    expect(count(report.movements, 'level_rise')).toBe(6);
    expect(count(report.movements, 'not_evaluated')).toBe(4);
    expect(count(report.movements, 'no_deviation')).toBe(1);
  });

  it('counts the days with a report and the days with a level reading', () => {
    expect(report.summary.daysWithLevel).toBe(17);
    expect(report.summary.daysWithReport).toBe(24);
  });

  it('measures the distance and the consumption in level points', () => {
    expect(report.summary.km).toBeGreaterThan(4800);
    expect(report.summary.km).toBeLessThan(5300);
    expect(report.summary.levelDropPts).toBeCloseTo(187, 0);
    expect(report.summary.levelDropKm).toBeGreaterThan(2400);
    expect(report.summary.levelDropKm).toBeLessThan(2700);
  });

  it('names the stretch the truck drove without a level reading', () => {
    expect(report.summary.gaps).toHaveLength(1);
    const [gap] = report.summary.gaps;
    const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
    expect(day(gap?.startMs ?? 0)).toBe('2026-11-03');
    expect(day(gap?.endMs ?? 0)).toBe('2026-11-12');
    expect(gap?.km).toBeGreaterThan(2000);
  });

  it('keeps the level as one median per half hour, at most 1,441 values', () => {
    const s = report.levelSeries;
    expect(s.stepMs).toBe(30 * 60_000);
    expect(s.values.length).toBeLessThanOrEqual(1441);
    expect(s.values.filter((v) => v != null).length).toBeGreaterThan(200);
    expect(s.values.every((v) => v == null || (v >= 0 && v <= 100))).toBe(true);
  });

  it('groups the places and tells the usual base from the place of the load', () => {
    expect(report.places.filter((p) => p.kind === 'base')).toHaveLength(1);
    expect(report.places.some((p) => p.kind === 'refuel')).toBe(true);
    for (const m of report.movements) {
      expect(report.places[m.place]).toBeDefined();
    }
    const refuel = report.movements.find((m) => m.reading === 'refuel');
    expect(report.places[refuel?.place ?? -1]?.kind).toBe('refuel');
  });
});

describe('periodReport: a truck with engine counter', () => {
  it('marks a drop that does not recover as a deviation with the status of the balance', () => {
    const b = honestCycles(new SeriesBuilder({ capacityL: 560, startLiters: 40 }), 4);
    b.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(b, 1);
    const analysis = analyzeFuel(b.points, { declaredCapacityL: 560 });
    const report = periodReport(b.points, analysis, { timeZone: TZ });
    const deviation = report.movements.find((m) => m.reading === 'deviation');
    expect(analysis.deviations.some((d) => d.status === 'confirmed')).toBe(true);
    expect(deviation?.reason).toBe('not_recovered');
    expect(deviation?.deviationStatus).toBe('confirmed');
    expect(deviation?.changePts).toBeLessThan(0);
    expect(report.movements.filter((m) => m.reading === 'refuel').length).toBeGreaterThan(3);
    expect(report.summary.gaps).toEqual([]);
  });

  it('a truck that never sends the level has no gaps, series or movements', () => {
    const b = new SeriesBuilder({ capacityL: 560, startLiters: 500, withLevel: false });
    b.drive(120).stop(30).drive(120);
    const analysis = analyzeFuel(b.points, { declaredCapacityL: 560 });
    const report = periodReport(b.points, analysis, { timeZone: TZ });
    expect(report.summary.gaps).toEqual([]);
    expect(report.levelSeries.values).toEqual([]);
    expect(report.movements).toEqual([]);
    expect(report.summary.km).toBeGreaterThan(190);
    expect(report.summary.daysWithLevel).toBe(0);
  });

  it('with no points returns an empty report', () => {
    const analysis = analyzeFuel([], { declaredCapacityL: null });
    const report = periodReport([], analysis, { timeZone: TZ });
    expect(report.summary).toMatchObject({
      km: 0,
      daysWithReport: 0,
      daysWithLevel: 0,
      stopsDetected: 0,
      stopsEvaluated: 0,
      gaps: [],
    });
    expect(report.movements).toEqual([]);
    expect(report.places).toEqual([]);
    expect(report.levelSeries.values).toEqual([]);
  });
});

describe('periodReport: the points before the report are context only', () => {
  const MIN = 60_000;

  it('counts days, distance, stops and movements from the report on', () => {
    const s = honestCycles(new SeriesBuilder({ capacityL: 560, startLiters: 200 }), 2);
    // On the road: a stop the report cuts in two started before it and is not listed.
    s.drive(30, 70, 32);
    const reportFromMs = s.nowMs + MIN;
    honestCycles(s, 2);
    const inside = s.points.filter((p) => p.tMs >= reportFromMs);
    const analysis = analyzeFuel(s.points, { declaredCapacityL: 560, reportFromMs });
    const report = periodReport(s.points, analysis, { timeZone: TZ, reportFromMs });
    const alone = periodReport(inside, analyzeFuel(inside, { declaredCapacityL: 560 }), {
      timeZone: TZ,
    });
    expect(report.summary.stopsDetected).toBe(alone.summary.stopsDetected);
    expect(report.summary.km).toBeCloseTo(alone.summary.km, 3);
    expect(report.summary.daysWithReport).toBe(alone.summary.daysWithReport);
    expect(report.summary.levelDropKm).toBeCloseTo(alone.summary.levelDropKm, 3);
    expect(report.levelSeries.startMs).toBe(alone.levelSeries.startMs);
    expect(report.levelSeries.values).toEqual(alone.levelSeries.values);
    expect(report.movements.map((m) => m.startMs)).toEqual(alone.movements.map((m) => m.startMs));
    expect(report.movements.every((m) => m.startMs >= reportFromMs)).toBe(true);
  });

  it('a stop of the report that follows a refuel of the margin still reads as settling', () => {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 200 }).drive(180, 70, 32);
    s.refuel(100, { stopMin: 10, settleHighPts: 25, settleMin: 60 });
    const reportFromMs = s.nowMs + MIN;
    s.drive(20, 70, 32);
    const stopStartMs = s.nowMs + MIN;
    s.stop(40).drive(240, 70, 32);
    honestCycles(s, 4);
    const analysis = analyzeFuel(s.points, { declaredCapacityL: 560, reportFromMs });
    const report = periodReport(s.points, analysis, { timeZone: TZ, reportFromMs });
    const movement = report.movements.find((m) => m.startMs === stopStartMs);
    expect(movement?.reading).toBe('not_evaluated');
    expect(movement?.reason).toBe('settling');
  });
});
