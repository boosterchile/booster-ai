import { describe, expect, it } from 'vitest';
import { analyzeFuel, verifiedCalibration } from './analyze-fuel.js';
import { reconcilePeriod, reconcileRefuels } from './reconcile.js';
import { SeriesBuilder, honestCycles } from './series.fixture.js';
import type { RefuelRecord } from './types.js';

function truck(opts: { engine?: boolean } = {}): SeriesBuilder {
  return new SeriesBuilder({
    capacityL: 560,
    startLiters: 200,
    withEngineCounter: opts.engine ?? true,
  });
}

describe('stops', () => {
  it('finds each stop and tells refuels apart from the level series', () => {
    const s = honestCycles(truck(), 1);
    const { stops } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(stops.filter((x) => x.kind === 'refuel')).toHaveLength(1);
    expect(stops.filter((x) => x.kind === 'normal')).toHaveLength(8);
  });

  it('a short refuel (3 min) is still a refuel, because the level rose', () => {
    const s = truck().drive(60).refuel(100, { stopMin: 3 }).drive(60);
    const { stops } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(stops.map((x) => x.kind)).toEqual(['refuel']);
  });
});

describe('points without GPS fix', () => {
  it('a run of 0,0 positions is not a stop', () => {
    const s = truck().drive(60).stop(30, { extractL: 60 }).drive(60);
    const points = s.points.map((p) => (p.speedKmh === 0 ? { ...p, lat: 0, lng: 0 } : p));
    expect(analyzeFuel(points, { declaredCapacityL: 560 }).stops).toEqual([]);
  });
});

describe('cycle that starts once the level has left the top (calibracion-combustible-dos-medidas)', () => {
  /** The sensor reads 100 % from 560 L up, and the tank holds 640: 80 L burn with the level stuck. */
  function stuckAtTheTop(): SeriesBuilder {
    return new SeriesBuilder({
      capacityL: 640,
      sensorFullL: 560,
      startLiters: 200,
      withEngineCounter: true,
    });
  }

  it('before, the litres burned with the level stuck at 100 % inflated the cycle', () => {
    const { calibration } = analyzeFuel(honestCycles(stuckAtTheTop(), 5).points, {
      declaredCapacityL: 560,
      cyclesBelowFull: false,
    });
    expect(calibration.source).toBe('truck');
    expect(calibration.litersPerPoint).toBeGreaterThan(6.2);
  });

  it('starting under 95 % leaves those litres out: the cycle gives what a point is worth', () => {
    const { calibration } = analyzeFuel(honestCycles(stuckAtTheTop(), 5).points, {
      declaredCapacityL: 560,
    });
    expect(calibration.source).toBe('truck');
    expect(calibration.cycles).toBe(4);
    expect(calibration.litersPerPoint).toBeGreaterThan(5.5);
    expect(calibration.litersPerPoint).toBeLessThan(5.7);
  });

  it('a level that never leaves the top before the next refuel gives no cycle', () => {
    const s = stuckAtTheTop();
    for (let c = 0; c < 5; c++) {
      s.refuel(640).drive(90, 70, 32).stop(30);
    }
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(calibration.cycles).toBe(0);
    expect(calibration.source).toBe('declared');
  });

  /** Partial refuels, and no readings from 3 h 58 min to 4 h 19 min after each. */
  function gapWhereTheCycleStarts(): SeriesBuilder {
    const s = truck();
    for (let c = 0; c < 4; c++) {
      s.refuel(230).drive(238, 70, 32).gap(20).drive(200, 70, 32);
    }
    return s;
  }

  it('before, a cycle without readings in its first 10 minutes was lost', () => {
    const { calibration } = analyzeFuel(gapWhereTheCycleStarts().points, {
      declaredCapacityL: 560,
      cyclesBelowFull: false,
    });
    expect(calibration.cycles).toBe(0);
  });

  it('the cycle starts at the first 10 minutes that do have readings', () => {
    const { calibration } = analyzeFuel(gapWhereTheCycleStarts().points, {
      declaredCapacityL: 560,
    });
    expect(calibration.cycles).toBe(3);
    expect(calibration.source).toBe('truck');
    expect(calibration.litersPerPoint).toBeGreaterThan(5.3);
    expect(calibration.litersPerPoint).toBeLessThan(5.9);
  });

  it('on an honest truck the cycles give the same with and without it', () => {
    const points = honestCycles(truck(), 5).points;
    const before = analyzeFuel(points, {
      declaredCapacityL: 560,
      cyclesBelowFull: false,
    }).calibration;
    const below = analyzeFuel(points, { declaredCapacityL: 560 }).calibration;
    expect(below.cycles).toBe(before.cycles);
    expect(Math.abs((below.litersPerPoint ?? 0) - (before.litersPerPoint ?? 0))).toBeLessThan(0.2);
  });
});

describe('calibration from the truck itself', () => {
  it('derives litres per point from the engine counter between refuels', () => {
    const s = honestCycles(truck(), 5);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(calibration.source).toBe('truck');
    expect(calibration.cycles).toBeGreaterThanOrEqual(3);
    expect(calibration.litersPerPoint).toBeGreaterThan(5.3);
    expect(calibration.litersPerPoint).toBeLessThan(5.9);
    expect(calibration.capacityMismatch).toBe(false);
  });

  it('flags a declared capacity that the data contradicts (LFGR63 had 200 L)', () => {
    const s = honestCycles(truck(), 5);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 200 });
    expect(calibration.capacityMismatch).toBe(true);
    expect(calibration.impliedCapacityL).toBeGreaterThan(530);
  });

  it('flags a 17 % difference too (KZXB64 had 600 L, its data gives ~500)', () => {
    const s = honestCycles(truck(), 5);
    expect(analyzeFuel(s.points, { declaredCapacityL: 680 }).calibration.capacityMismatch).toBe(
      true,
    );
  });

  it('with fewer than 3 cycles it falls back to the declared capacity', () => {
    const s = honestCycles(truck(), 2);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 600 });
    expect(calibration.source).toBe('declared');
    expect(calibration.litersPerPoint).toBe(6);
    expect(calibration.capacityMismatch).toBe(false);
  });

  it('without engine counter nor capacity there is no calibration', () => {
    const s = honestCycles(truck({ engine: false }), 4);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: null });
    expect(calibration.source).toBe('none');
    expect(calibration.litersPerPoint).toBeNull();
  });
});

describe('a calibration has to be verified before the balance confirms', () => {
  /** Two cycles: not enough to calibrate from the truck, so the declared capacity is used. */
  function fewCycles(extractL = 0): SeriesBuilder {
    const s = honestCycles(truck(), 2);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL }).drive(240, 70, 32);
    return s;
  }

  it('measured in the truck and close to the declared one: verified', () => {
    const { calibration } = analyzeFuel(honestCycles(truck(), 5).points, {
      declaredCapacityL: 560,
    });
    expect(calibration.source).toBe('truck');
    expect(calibration.verified).toBe(true);
  });

  it('measured in the truck with no declared capacity to compare: verified, as before', () => {
    const { calibration } = analyzeFuel(honestCycles(truck(), 5).points, {
      declaredCapacityL: null,
    });
    expect(calibration.source).toBe('truck');
    expect(calibration.verified).toBe(true);
  });

  it('measured in the truck but more than 15 % away from the declared one: not verified', () => {
    const { calibration } = analyzeFuel(honestCycles(truck(), 5).points, {
      declaredCapacityL: 200,
    });
    expect(calibration.capacityMismatch).toBe(true);
    expect(calibration.verified).toBe(false);
  });

  it('measured in the truck but the driving of the window gives 21 % less: not verified', () => {
    const cal = { litersPerPoint: 6.39, source: 'truck', capacityMismatch: false } as const;
    expect(verifiedCalibration(cal, 5.05)).toBe(false);
  });

  it('measured in the truck and the driving of the window agrees: verified', () => {
    const cal = { litersPerPoint: 5.41, source: 'truck', capacityMismatch: false } as const;
    expect(verifiedCalibration(cal, 4.72)).toBe(true);
  });

  it('measured in the truck and too little driving to compare: verified, as before', () => {
    const cal = { litersPerPoint: 6.39, source: 'truck', capacityMismatch: false } as const;
    expect(verifiedCalibration(cal, null)).toBe(true);
  });

  it('measured in the truck, the driving agrees but the declared capacity does not: not verified', () => {
    const cal = { litersPerPoint: 5.6, source: 'truck', capacityMismatch: true } as const;
    expect(verifiedCalibration(cal, 5.5)).toBe(false);
  });

  it('declared and the driving of the window agrees with it: verified', () => {
    const { calibration } = analyzeFuel(fewCycles().points, { declaredCapacityL: 600 });
    expect(calibration.source).toBe('declared');
    expect(calibration.drivingLitersPerPoint).toBeGreaterThan(5.2);
    expect(calibration.drivingLitersPerPoint).toBeLessThan(6);
    expect(calibration.verified).toBe(true);
  });

  it('declared 760 L on a 560 L tank: the driving of the window contradicts it', () => {
    const { calibration } = analyzeFuel(fewCycles().points, { declaredCapacityL: 760 });
    expect(calibration.source).toBe('declared');
    expect(calibration.litersPerPoint).toBe(7.6);
    expect(calibration.drivingLitersPerPoint).toBeLessThan(6);
    expect(calibration.verified).toBe(false);
  });

  it('declared and too little driving to check it: not verified', () => {
    const s = truck().drive(60, 70, 32).stop(30).drive(60, 70, 32);
    const { calibration } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(calibration.source).toBe('declared');
    expect(calibration.drivingLitersPerPoint).toBeNull();
    expect(calibration.verified).toBe(false);
  });

  it('with a verified declared calibration the balance confirms', () => {
    const { deviations } = analyzeFuel(fewCycles(60).points, { declaredCapacityL: 600 });
    expect(deviations).toHaveLength(1);
    expect(deviations[0]?.status).toBe('confirmed');
    expect(deviations[0]?.reason).toBe('missing_liters');
  });

  it('with an unverified calibration the balance computes but does not confirm', () => {
    const { deviations } = analyzeFuel(fewCycles(60).points, { declaredCapacityL: 760 });
    expect(deviations).toHaveLength(1);
    const [d] = deviations;
    expect(d?.status).toBe('unconfirmed');
    expect(d?.reason).toBe('unverified_calibration');
    // Booster still sees what the balance says.
    expect(d?.missingL).toBeGreaterThan(30);
    expect(d?.engineL).not.toBeNull();
    expect(d?.levelBeforePct).not.toBeNull();
  });

  it('a balance that squares is discarded whatever the calibration', () => {
    const noise = Array.from({ length: 40 }, (_, i) => (i >= 20 ? -7 : 0));
    const s = honestCycles(truck(), 2);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(40, { noise })
      .drive(240, 70, 32, (i) => (i < 100 ? -7 : 0));
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 760 });
    expect(deviations).toHaveLength(1);
    expect(deviations[0]?.status).toBe('discarded');
    expect(deviations[0]?.reason).toBe('balance_ok');
  });

  it('the period balance does not confirm with an unverified calibration either', () => {
    const jerrycans = (declaredCapacityL: number) => {
      const s = honestCycles(truck(), 4);
      for (let c = 0; c < 2; c++) {
        s.refuel(560, { stopMin: 20 });
        for (let leg = 0; leg < 8; leg++) {
          s.drive(90, 70, 32).stop(30, { extractL: leg < 5 ? 20 : 0 });
        }
      }
      return analyzeFuel(s.points, { declaredCapacityL });
    };
    expect(jerrycans(560).stopBalance.status).toBe('confirmed');
    const wrong = jerrycans(200);
    expect(wrong.calibration.verified).toBe(false);
    expect(wrong.stopBalance.exceeds).toBe(true);
    expect(wrong.stopBalance.status).toBe('unconfirmed');
  });
});

describe('single drop at a stop', () => {
  it('an honest month shows nothing to the client', () => {
    const s = honestCycles(truck(), 6);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations.filter((d) => d.status === 'confirmed')).toEqual([]);
  });

  it('confirms 60 L taken at a stop, with the litres within ±25 %', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 1);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    const confirmed = deviations.filter((d) => d.status === 'confirmed');
    expect(confirmed).toHaveLength(1);
    const missing = confirmed[0]?.missingL ?? 0;
    expect(missing).toBeGreaterThan(45);
    expect(missing).toBeLessThan(75);
    expect(confirmed[0]?.reason).toBe('missing_liters');
  });

  it('without the engine counter the same drop is only a candidate for Booster (D2)', () => {
    const s = honestCycles(truck({ engine: false }), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations).toHaveLength(1);
    expect(deviations[0]?.status).toBe('unconfirmed');
    expect(deviations[0]?.reason).toBe('no_engine_counter');
  });

  it('the 28-oct case: a partial refuel that reads high and settles is not a deviation', () => {
    const s = honestCycles(truck(), 4);
    s.drive(200, 70, 32)
      .refuel(100, { stopMin: 3, settleHighPts: 25, settleMin: 60 })
      .stop(50)
      .drive(240, 70, 32);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations).toEqual([]);
  });

  it('a drop that comes back after leaving is noise, not a candidate', () => {
    const noise = Array.from({ length: 30 }, (_, i) => (i >= 25 ? -7 : 0));
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(120, 70, 32).stop(30, { noise }).drive(120, 70, 32);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations).toEqual([]);
  });

  it('is not evaluated with the tank under 15 %', () => {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 70 });
    s.drive(30).stop(30, { extractL: 40 }).drive(30);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations).toEqual([]);
  });

  it('a refuel inside the balance window leaves the candidate unconfirmed', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(40, { extractL: 60 })
      .drive(100, 70, 32)
      .refuel(300)
      .drive(200);
    const { deviations } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations).toHaveLength(1);
    expect(deviations[0]?.status).toBe('unconfirmed');
    expect(deviations[0]?.reason).toBe('refuel_nearby');
  });
});

describe('small repeated extractions', () => {
  it('ten 20 L jerrycans at stops exceed the period floor of a quiet sensor', () => {
    const s = honestCycles(truck(), 4);
    for (let c = 0; c < 2; c++) {
      s.refuel(560, { stopMin: 20 });
      for (let leg = 0; leg < 8; leg++) {
        s.drive(90, 70, 32).stop(30, { extractL: leg < 5 ? 20 : 0 });
      }
    }
    const { stopBalance } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(stopBalance.exceeds).toBe(true);
    expect(stopBalance.status).toBe('confirmed');
    expect(stopBalance.netL ?? 0).toBeGreaterThan(150);
  });

  it('a drop already reported on its own does not count again as accumulated loss', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 1);
    const { deviations, stopBalance } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(deviations.filter((d) => d.status === 'confirmed')).toHaveLength(1);
    expect(stopBalance.exceeds).toBe(false);
    expect(Math.abs(stopBalance.netPts)).toBeLessThan(2);
  });

  it('an honest period stays under the floor', () => {
    const s = honestCycles(truck(), 6);
    const { stopBalance } = analyzeFuel(s.points, { declaredCapacityL: 560 });
    expect(stopBalance.exceeds).toBe(false);
    expect(stopBalance.floorL).not.toBeNull();
  });
});

describe('reconciliation with registered loads (D4)', () => {
  function period(extractL: number) {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 100 }).drive(30);
    const records: RefuelRecord[] = [];
    const startMs = s.nowMs;
    for (let c = 0; c < 4; c++) {
      records.push({ tMs: s.nowMs + 60_000, liters: 400 });
      s.refuel(400, { stopMin: 20 });
      for (let leg = 0; leg < 8; leg++) {
        s.drive(90, 70, 32).stop(30, { extractL: leg % 4 === 0 ? extractL : 0 });
      }
    }
    return reconcilePeriod({
      points: s.points,
      records,
      litersPerPoint: 5.6,
      startMs,
      endMs: s.nowMs,
    });
  }

  it('loads minus engine minus stock change finds jerrycans the level cannot see', () => {
    const result = period(15);
    expect(result).not.toBeNull();
    expect(result?.missingL ?? 0).toBeGreaterThan(90);
    expect(result?.missingL ?? 0).toBeLessThan(150);
    expect(result?.exceeds).toBe(true);
  });

  it('an honest period reconciles within tolerance', () => {
    const result = period(0);
    expect(result?.exceeds).toBe(false);
    expect(Math.abs(result?.missingL ?? 99)).toBeLessThan(20);
  });

  it('without engine counter there is no period balance', () => {
    const s = honestCycles(truck({ engine: false }), 2);
    const result = reconcilePeriod({
      points: s.points,
      records: [],
      litersPerPoint: 5.6,
      startMs: s.points[0]?.tMs ?? 0,
      endMs: s.nowMs,
    });
    expect(result).toBeNull();
  });

  it('a registered load that did not reach the tank is an incomplete load', () => {
    const s = truck().drive(120);
    const loadAt = s.nowMs + 5 * 60_000;
    s.refuel(150, { stopMin: 15 }).drive(5 * 60, 70, 20);
    const analysis = analyzeFuel(s.points, { declaredCapacityL: 560 });
    const result = reconcileRefuels({
      points: s.points,
      stops: analysis.stops,
      records: [{ tMs: loadAt, liters: 300 }],
      litersPerPoint: 5.6,
    });
    expect(result).toHaveLength(1);
    expect(result[0]?.incomplete).toBe(true);
    expect(result[0]?.deliveredL ?? 0).toBeGreaterThan(120);
    expect(result[0]?.deliveredL ?? 0).toBeLessThan(180);
  });

  it('a load with no refuel seen near it is reported as unmatched', () => {
    const s = truck().drive(600);
    const result = reconcileRefuels({
      points: s.points,
      stops: [],
      records: [{ tMs: s.points[100]?.tMs ?? 0, liters: 100 }],
      litersPerPoint: 5.6,
    });
    expect(result[0]?.matched).toBe(false);
    expect(result[0]?.incomplete).toBe(false);
  });
});

describe('the balance takes the nearest settled reading on each side', () => {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const OPTS = { declaredCapacityL: 560 };

  /** Four honest cycles, a full tank and four hours of driving: a verified calibration. */
  function ready(): SeriesBuilder {
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32);
    return s;
  }

  function at(s: SeriesBuilder, startMs: number) {
    const found = analyzeFuel(s.points, OPTS).deviations.find((d) => d.startMs === startMs);
    if (!found) {
      throw new Error('the fixture has no deviation at that stop');
    }
    return found;
  }

  it('with data in the fixed slot the references are 2 h away, as before', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const d = at(s, startMs);
    expect(d.status).toBe('confirmed');
    expect(d.levelBeforeAtMs).toBe(d.startMs - 2 * HOUR);
    expect(d.levelAfterAtMs).toBe(d.endMs + 2 * HOUR);
  });

  it('the truck was off before the stop: it takes the last reading before the pause', () => {
    const s = ready();
    const lastBeforeGapMs = s.nowMs;
    s.gap(240).drive(30, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const d = at(s, startMs);
    expect(d.status).toBe('confirmed');
    expect(d.reason).toBe('missing_liters');
    expect(d.missingL).toBeGreaterThan(45);
    expect(d.missingL).toBeLessThan(75);
    expect(d.levelBeforeAtMs).toBe(lastBeforeGapMs);
  });

  it('the truck was off after the stop: it takes the first reading after the pause', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(30, 70, 32).gap(240);
    const firstAfterGapMs = s.nowMs + MIN;
    s.drive(240, 70, 32);
    const d = at(s, startMs);
    expect(d.status).toBe('confirmed');
    expect(d.missingL).toBeGreaterThan(45);
    expect(d.missingL).toBeLessThan(75);
    expect(d.levelAfterAtMs).toBe(firstAfterGapMs);
  });

  it('an honest drop next to a pause is still discarded', () => {
    const s = ready();
    s.gap(240).drive(30, 70, 32);
    const startMs = s.nowMs + MIN;
    // The engine idles hard at the stop: the level drops and the counter explains it.
    s.stop(120, { idleLitersPerHour: 20 }).drive(240, 70, 32);
    const d = analyzeFuel(s.points, OPTS).deviations.find((x) => x.startMs === startMs);
    expect(d?.status ?? 'discarded').toBe('discarded');
  });

  it('it does not look further than 6 hours', () => {
    const s = ready();
    s.gap(7 * 60).drive(30, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const d = at(s, startMs);
    expect(d.status).toBe('unconfirmed');
    expect(d.reason).toBe('no_data');
    expect(d.levelBeforeAtMs).toBeNull();
  });

  it('the reach can be set: with 24 hours the same stop has a balance', () => {
    const s = ready();
    s.gap(7 * 60).drive(30, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const d = analyzeFuel(s.points, { ...OPTS, balanceReachMs: 24 * HOUR }).deviations.find(
      (x) => x.startMs === startMs,
    );
    expect(d?.status).toBe('confirmed');
  });

  it('it does not look past a refuel that is still settling', () => {
    const s = honestCycles(truck(), 4);
    // A partial refuel settles for 4 h; the only reading before the pause is inside that time.
    s.refuel(560).drive(600, 70, 32).refuel(150).drive(90, 70, 32).gap(240).drive(30, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const d = at(s, startMs);
    expect(d.status).toBe('unconfirmed');
    expect(['no_data', 'refuel_nearby']).toContain(d.reason);
    expect(d.missingL).toBeNull();
  });

  it('a refuel the equipment did not see, inside the pause, leaves the balance open', () => {
    const s = ready().drive(360, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(30, 70, 32);
    const offMs = s.nowMs;
    s.drive(20, 70, 32).refuel(300).drive(20, 70, 32);
    const onMs = s.nowMs;
    s.gap(200).drive(240, 70, 32);
    // The equipment was off while the truck refuelled: those points never arrived.
    const points = s.points.filter((p) => p.tMs <= offMs || p.tMs > onMs);
    const d = analyzeFuel(points, OPTS).deviations.find((x) => x.startMs === startMs);
    expect(d?.status).toBe('unconfirmed');
    expect(d?.reason).toBe('refuel_nearby');
    expect(d?.missingL).toBeNull();
  });

  it('it does not look past another candidate stop', () => {
    const s = ready();
    const firstMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(10, 70, 32).gap(240).drive(10, 70, 32);
    const secondMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const first = at(s, firstMs);
    const second = at(s, secondMs);
    // The half hour after the pause runs into the second stop.
    expect(first.reason).toBe('no_data');
    expect(first.missingL).toBeNull();
    // And the half hour before the pause runs into the first one.
    expect(second.reason).toBe('no_data');
    expect(second.missingL).toBeNull();
  });
});

describe('a drop that the level gives back 30 to 90 min later is not a candidate', () => {
  /** The reading drops 8 points at the end of the stop and stays low for `lowMin` of driving. */
  function readingDrop(builder: SeriesBuilder, lowMin: number, litersPerHour = 32): SeriesBuilder {
    const drop = Array.from({ length: 30 }, (_, i) => (i >= 20 ? -8 : 0));
    const s = honestCycles(builder, 4);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(30, { noise: drop })
      .drive(240, 70, litersPerHour, (i) => (i < lowMin ? -8 : 0));
    return s;
  }

  it('the level comes back 35 min after leaving: not a candidate', () => {
    const s = readingDrop(truck(), 35);
    expect(analyzeFuel(s.points, { declaredCapacityL: 560 }).deviations).toEqual([]);
    expect(
      analyzeFuel(s.points, { declaredCapacityL: 560, lateRecovery: false }).deviations,
    ).toHaveLength(1);
  });

  it('the reading at that stop is altered all the same: it stays out of the accumulated balance', () => {
    const s = readingDrop(truck(), 35);
    const now = analyzeFuel(s.points, { declaredCapacityL: 560 });
    const before = analyzeFuel(s.points, { declaredCapacityL: 560, lateRecovery: false });
    expect(now.stopBalance.stops).toBe(before.stopBalance.stops);
    expect(now.stopBalance.netPts).toBe(before.stopBalance.netPts);
  });

  it('the level is still low 90 min after leaving: still a candidate', () => {
    const s = readingDrop(truck(), 240);
    expect(analyzeFuel(s.points, { declaredCapacityL: 560 }).deviations).toHaveLength(1);
  });

  it('a refuel after the stop is not a recovery: the level is not looked at beyond it', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(30, { extractL: 60 })
      .drive(40, 70, 32)
      .refuel(300)
      .drive(240, 70, 32);
    expect(analyzeFuel(s.points, { declaredCapacityL: 560 }).deviations).toHaveLength(1);
  });

  it('without engine counter only the level counts: what the engine burned hides the recovery', () => {
    const s = readingDrop(truck({ engine: false }), 35);
    expect(analyzeFuel(s.points, { declaredCapacityL: 560 }).deviations).toHaveLength(1);
  });

  it('without engine counter a level that comes back in full is a recovery', () => {
    const s = readingDrop(truck({ engine: false }), 35, 6);
    expect(analyzeFuel(s.points, { declaredCapacityL: 560 }).deviations).toEqual([]);
    expect(
      analyzeFuel(s.points, { declaredCapacityL: 560, lateRecovery: false }).deviations,
    ).toHaveLength(1);
  });
});

describe('a small rise is a refuel only if it is still there an hour later', () => {
  const MIN = 60_000;
  const OPTS = { declaredCapacityL: 560 };
  /** The reading jumps `pts` at minute 5 of a 20 min stop and is gone when the truck leaves. */
  const jump = (pts: number) => Array.from({ length: 20 }, (_, i) => (i >= 5 ? pts : 0));

  function ready(engine = true): SeriesBuilder {
    const s = honestCycles(truck({ engine }), 4);
    s.refuel(560).drive(360, 70, 32);
    return s;
  }

  function kindAt(
    s: SeriesBuilder,
    startMs: number,
    opts: { declaredCapacityL: number; records?: RefuelRecord[] } = OPTS,
  ) {
    const stop = analyzeFuel(s.points, opts).stops.find((x) => x.startMs === startMs);
    if (!stop) {
      throw new Error('the fixture has no stop there');
    }
    return stop.kind;
  }

  it('a rise of 10 points that is gone an hour later is a normal stop where the level rose', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(10) }).drive(240, 70, 32);
    const { stops } = analyzeFuel(s.points, OPTS);
    const stop = stops.find((x) => x.startMs === startMs);
    expect(stop?.kind).toBe('normal');
    expect(stop?.dropPts).toBeLessThanOrEqual(-8);
  });

  it('a real refuel of 60 L (11 points) is still there an hour later: a refuel', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.refuel(60, { stopMin: 20 }).drive(240, 70, 32);
    expect(kindAt(s, startMs)).toBe('refuel');
  });

  it('a rise of 15 points or more is a refuel without waiting (D3)', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(16) }).drive(240, 70, 32);
    expect(kindAt(s, startMs)).toBe('refuel');
  });

  it('without readings an hour later it counts as a refuel, as before', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(10) }).drive(30, 70, 32);
    expect(kindAt(s, startMs)).toBe('refuel');
  });

  it('a registered load at that time confirms it, sustained or not', () => {
    const s = ready();
    const startMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(10) }).drive(240, 70, 32);
    const records = [{ tMs: startMs + 10 * MIN, liters: 55 }];
    expect(kindAt(s, startMs, { ...OPTS, records })).toBe('refuel');
  });

  it('without engine counter nothing changes (D4)', () => {
    const s = ready(false);
    const startMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(10) }).drive(240, 70, 32);
    expect(kindAt(s, startMs)).toBe('refuel');
  });

  it('the reading around a rise that was not a refuel is altered: the next stops still wait', () => {
    const s = ready();
    const riseMs = s.nowMs + MIN;
    s.stop(20, { noise: jump(10) }).drive(60, 70, 32);
    const startMs = s.nowMs + MIN;
    // One hour after the rise: inside the 4 h a partial refuel takes to settle.
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    const { stops, deviations } = analyzeFuel(s.points, OPTS);
    expect(stops.find((x) => x.startMs === riseMs)?.riseNotSustained).toBe(true);
    expect(deviations.find((x) => x.startMs === startMs)).toBeUndefined();
  });
});

describe('the window has a margin of context before it', () => {
  const MIN = 60_000;
  const OPTS = { declaredCapacityL: 560 };

  /**
   * A partial refuel that reads high and settles, and 20 min later a stop where
   * the reading comes down 7 points. Then honest cycles to calibrate the truck.
   */
  function refuelThenSettlingStop(): {
    s: SeriesBuilder;
    refuelEndMs: number;
    stopStartMs: number;
  } {
    const s = truck().drive(180, 70, 32);
    s.refuel(100, { stopMin: 10, settleHighPts: 25, settleMin: 60 });
    const refuelEndMs = s.nowMs;
    s.drive(20, 70, 32);
    const stopStartMs = s.nowMs + MIN;
    s.stop(40).drive(240, 70, 32);
    honestCycles(s, 4);
    return { s, refuelEndMs, stopStartMs };
  }

  it('with the refuel in the series the stop after it is not a deviation', () => {
    const { s } = refuelThenSettlingStop();
    expect(analyzeFuel(s.points, OPTS).deviations).toEqual([]);
  });

  it('the bug: a window that starts after the refuel reports that stop, with no data before', () => {
    const { s, refuelEndMs, stopStartMs } = refuelThenSettlingStop();
    const cut = s.points.filter((p) => p.tMs > refuelEndMs);
    const { deviations } = analyzeFuel(cut, OPTS);
    expect(deviations.map((d) => [d.startMs, d.status, d.reason, d.levelBeforePct])).toEqual([
      [stopStartMs, 'unconfirmed', 'no_data', null],
    ]);
  });

  it('with the margin read and the report starting after the refuel, the stop is not reported', () => {
    const { s, refuelEndMs } = refuelThenSettlingStop();
    const { deviations } = analyzeFuel(s.points, { ...OPTS, reportFromMs: refuelEndMs + MIN });
    expect(deviations).toEqual([]);
  });

  it('a stop that starts before the report does is not reported, even if it ends inside', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32);
    const startMs = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 1);
    expect(analyzeFuel(s.points, OPTS).deviations.map((d) => d.startMs)).toEqual([startMs]);
    const inside = analyzeFuel(s.points, { ...OPTS, reportFromMs: startMs + 10 * MIN });
    expect(inside.deviations).toEqual([]);
  });

  it('a stop with all its context inside the report gives the same with and without margin', () => {
    const s = honestCycles(truck(), 4);
    const reportFromMs = s.nowMs + MIN;
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 4);
    const whole = analyzeFuel(s.points, { ...OPTS, reportFromMs }).deviations;
    const alone = analyzeFuel(
      s.points.filter((p) => p.tMs >= reportFromMs),
      OPTS,
    ).deviations;
    expect(whole).toHaveLength(1);
    expect(whole.map((d) => [d.startMs, d.status, d.reason])).toEqual(
      alone.map((d) => [d.startMs, d.status, d.reason]),
    );
  });

  it('the accumulated balance counts only the stops of the report', () => {
    const s = honestCycles(truck(), 4);
    const reportFromMs = s.nowMs + MIN;
    honestCycles(s, 4);
    const all = analyzeFuel(s.points, OPTS).stopBalance.stops;
    const reported = analyzeFuel(s.points, { ...OPTS, reportFromMs }).stopBalance.stops;
    const alone = analyzeFuel(
      s.points.filter((p) => p.tMs >= reportFromMs),
      OPTS,
    ).stopBalance.stops;
    expect(reported).toBeLessThan(all);
    expect(reported).toBe(alone);
  });
});
