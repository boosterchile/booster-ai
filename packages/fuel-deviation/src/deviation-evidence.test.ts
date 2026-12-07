import { describe, expect, it } from 'vitest';
import { analyzeFuel } from './analyze-fuel.js';
import { type DeviationEvidence, deviationEvidence } from './deviation-evidence.js';
import { SeriesBuilder, honestCycles } from './series.fixture.js';
import type { FuelAnalysis, FuelPoint, RefuelRecord, StopDeviation } from './types.js';

const HOUR = 3_600_000;
const MIN = 60_000;

function truck(opts: { engine?: boolean; ignition?: boolean } = {}): SeriesBuilder {
  return new SeriesBuilder({
    capacityL: 560,
    startLiters: 200,
    withEngineCounter: opts.engine ?? true,
    withIgnition: opts.ignition ?? true,
  });
}

interface Case {
  points: FuelPoint[];
  analysis: FuelAnalysis;
  deviation: StopDeviation;
  evidence: DeviationEvidence;
}

/** 60 L leave the tank at a 40 min stop; the key is off from minute 10 to 30. */
function extraction(
  opts: {
    engine?: boolean;
    ignition?: boolean;
    ignitionOff?: readonly [number, number] | null;
    records?: (stopStartMs: number) => RefuelRecord[];
    periodPtsPer100Km?: number | null;
    declaredCapacityL?: number;
  } = {},
): Case {
  const s = honestCycles(truck(opts), 4);
  s.refuel(560).drive(240, 70, 32);
  const stopStartMs = s.nowMs + MIN;
  s.stop(40, {
    extractL: 60,
    ...(opts.ignitionOff === null ? {} : { ignitionOff: opts.ignitionOff ?? [10, 30] }),
  }).drive(240, 70, 32);
  honestCycles(s, 1);
  const records = opts.records?.(stopStartMs) ?? [];
  const analysis = analyzeFuel(s.points, {
    declaredCapacityL: opts.declaredCapacityL ?? 560,
    records,
  });
  const deviation = analysis.deviations.find((d) => d.startMs === stopStartMs);
  if (!deviation) {
    throw new Error('the fixture has no deviation at the extraction stop');
  }
  const evidence = deviationEvidence(s.points, analysis, deviation, {
    dayStartMs: stopStartMs - 12 * HOUR,
    dayEndMs: stopStartMs + 12 * HOUR,
    records,
    periodPtsPer100Km: opts.periodPtsPer100Km === undefined ? 8 : opts.periodPtsPer100Km,
  });
  return { points: s.points, analysis, deviation, evidence };
}

describe('deviationEvidence: a confirmed drop with engine counter', () => {
  const c = extraction();

  it('keeps the level of the day every 5 minutes', () => {
    const { level } = c.evidence;
    expect(level.stepMs).toBe(5 * MIN);
    expect(level.values.length).toBe(24 * 12);
    expect(level.values.filter((v) => v != null).length).toBeGreaterThan(250);
  });

  it('keeps the track from 3 h before to 3 h after, reduced', () => {
    const { track, windowStartMs, windowEndMs } = c.evidence;
    expect(windowStartMs).toBe(c.deviation.startMs - 3 * HOUR);
    expect(windowEndMs).toBe(c.deviation.endMs + 3 * HOUR);
    expect(track.length).toBeGreaterThan(20);
    expect(track.length).toBeLessThanOrEqual(300);
    expect(track.every((p) => p.tMs >= windowStartMs && p.tMs <= windowEndMs)).toBe(true);
  });

  it('numbers the stops of the window and marks the one of the deviation', () => {
    const marked = c.evidence.stops.filter((s) => s.isDeviation);
    expect(marked).toHaveLength(1);
    expect(marked[0]?.startMs).toBe(c.deviation.startMs);
    expect(c.evidence.stops.map((s) => s.number)).toEqual(c.evidence.stops.map((_, i) => i + 1));
  });

  it('tells what happened step by step: drive, stop, drive', () => {
    const kinds = c.evidence.timeline.map((t) => t.kind);
    expect(kinds).toEqual(['drive', 'stop', 'drive']);
    const [before, stop, after] = c.evidence.timeline;
    // 3 h at 70 km/h along a parallel at 33° S: the fixture moves in degrees of longitude.
    expect(before?.km).toBeGreaterThan(160);
    expect(stop?.km).toBeLessThan(1);
    expect(stop?.stop).toBe(1);
    expect((stop?.levelStartPct ?? 0) - (stop?.levelEndPct ?? 0)).toBeGreaterThan(8);
    expect(after?.engineL).toBeGreaterThan(80);
  });

  it('finds the ignition cut during the stop, with the level on each side', () => {
    expect(c.evidence.hasIgnition).toBe(true);
    expect(c.evidence.ignitionCuts).toHaveLength(1);
    const [cut] = c.evidence.ignitionCuts;
    expect(cut?.offMs).toBe(c.deviation.startMs + 10 * MIN);
    expect(cut?.onMs).toBe(c.deviation.startMs + 30 * MIN);
    expect((cut?.levelBeforePct ?? 0) - (cut?.levelAfterPct ?? 0)).toBeGreaterThan(8);
  });

  it('runs the five checks', () => {
    const { checks } = c.evidence;
    expect(checks.engine.result).toBe('does_not_explain');
    expect(checks.engine.engineL).toBe(0);
    expect(checks.refuel.result).toBe('none');
    expect(checks.recovery.result).toBe('does_not_recover');
    expect(checks.ignition.result).toBe('changes_with_ignition');
    expect(checks.balance.result).toBe('missing');
    expect(checks.balance.missingL).toBeGreaterThan(45);
    expect(checks.balance.missingL).toBeLessThan(75);
    expect(checks.balance.toleranceL).toBeGreaterThan(0);
  });

  it('is the same evidence when computed again', () => {
    const again = deviationEvidence(c.points, c.analysis, c.deviation, {
      dayStartMs: c.deviation.startMs - 12 * HOUR,
      dayEndMs: c.deviation.startMs + 12 * HOUR,
      records: [],
      periodPtsPer100Km: 8,
    });
    expect(again).toEqual(c.evidence);
  });
});

describe('deviationEvidence: what each check says in other cases', () => {
  it('the level drops with the key on when there is no cut', () => {
    const c = extraction({ ignitionOff: null });
    expect(c.evidence.ignitionCuts).toEqual([]);
    expect(c.evidence.checks.ignition.result).toBe('drops_with_ignition_on');
  });

  it('without the key in the data, the ignition check has nothing to say', () => {
    const c = extraction({ ignition: false });
    expect(c.evidence.hasIgnition).toBe(false);
    expect(c.evidence.checks.ignition.result).toBe('unknown');
  });

  it('without engine counter the balance cannot be computed and the consumption comes from the km', () => {
    const c = extraction({ engine: false });
    expect(c.deviation.status).toBe('unconfirmed');
    expect(c.evidence.checks.balance.result).toBe('not_computable');
    expect(c.evidence.checks.balance.missingL).toBeNull();
    expect(c.evidence.checks.engine.engineL).toBeNull();
    expect(c.evidence.checks.engine.expectedDropPts).toBeLessThan(1);
    expect(c.evidence.checks.engine.result).toBe('does_not_explain');
  });

  it('with an unverified calibration the balance settles nothing, and keeps its litres', () => {
    const c = extraction({ declaredCapacityL: 200 });
    expect(c.analysis.calibration.verified).toBe(false);
    expect(c.deviation.status).toBe('unconfirmed');
    expect(c.deviation.reason).toBe('unverified_calibration');
    expect(c.evidence.checks.balance.result).toBe('not_computable');
    expect(c.evidence.checks.balance.reason).toBe('unverified_calibration');
    expect(c.evidence.checks.balance.missingL).toBeGreaterThan(30);
  });

  it('without counter nor period consumption, the engine check is unknown', () => {
    const c = extraction({ engine: false, periodPtsPer100Km: null });
    expect(c.evidence.checks.engine.result).toBe('unknown');
  });

  it('a registered load 30 min before the stop is a refuel nearby', () => {
    const c = extraction({
      engine: false,
      records: (startMs) => [{ tMs: startMs - 30 * MIN, liters: 100 }],
    });
    expect(c.evidence.checks.refuel.result).toBe('refuel_nearby');
    expect(c.evidence.nearbyRefuels).toEqual([
      { tMs: c.deviation.startMs - 30 * MIN, source: 'registered', liters: 100, risePts: null },
    ]);
    expect(c.evidence.checks.refuel.minutesBefore).toBe(30);
  });

  it('a deviation that is not a stop of the analysis is rejected', () => {
    const c = extraction();
    expect(() =>
      deviationEvidence(
        c.points,
        c.analysis,
        { ...c.deviation, startMs: c.deviation.startMs + 1 },
        { dayStartMs: 0, dayEndMs: HOUR, records: [], periodPtsPer100Km: null },
      ),
    ).toThrow(/stop/);
  });

  it('a week-long chart widens the step instead of growing', () => {
    const c = extraction();
    const e = deviationEvidence(c.points, c.analysis, c.deviation, {
      dayStartMs: c.deviation.startMs - 4 * 24 * HOUR,
      dayEndMs: c.deviation.startMs + 4 * 24 * HOUR,
      records: [],
      periodPtsPer100Km: 8,
    });
    expect(e.level.values.length).toBeLessThanOrEqual(600);
    expect(e.level.stepMs % (5 * MIN)).toBe(0);
    expect(e.level.stepMs).toBeGreaterThan(5 * MIN);
  });
});
