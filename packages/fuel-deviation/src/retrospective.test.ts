import { describe, expect, it } from 'vitest';
import { retrospectiveWindow, sumRetrospectives } from './retrospective.js';
import { SeriesBuilder, honestCycles } from './series.fixture.js';

function truck(opts: { engine?: boolean } = {}): SeriesBuilder {
  return new SeriesBuilder({
    capacityL: 560,
    startLiters: 200,
    withEngineCounter: opts.engine ?? true,
  });
}

const OPTS = { declaredCapacityL: 560 };

describe('retrospective of one truck window', () => {
  it('counts in how many evaluable stops the balance can be computed', () => {
    const s = honestCycles(truck(), 4);
    const r = retrospectiveWindow(s.points, OPTS);
    expect(r.hasLevel).toBe(true);
    expect(r.hasEngineCounter).toBe(true);
    expect(r.stops.evaluable).toBeGreaterThan(0);
    expect(r.stops.evaluable).toBeLessThanOrEqual(r.stops.normal);
    expect(
      r.balance.computable + r.balance.noData + r.balance.refuelNearby + r.balance.notApplicable,
    ).toBe(r.stops.evaluable);
    expect(r.balance.computable).toBeGreaterThan(0);
    expect(r.balance.notApplicable).toBe(0);
  });

  it('a stop next to a pause longer than the reach has no data for the balance', () => {
    const tail = (gapMin: number) => {
      const s = honestCycles(truck(), 4);
      s.refuel(560).drive(240, 70, 32);
      if (gapMin > 0) {
        s.gap(gapMin);
      }
      s.drive(30, 70, 32).stop(30).drive(240, 70, 32);
      return retrospectiveWindow(s.points, { ...OPTS, simulate: false });
    };
    expect(tail(7 * 60).balance.noData).toBe(tail(0).balance.noData + 1);
    expect(tail(7 * 60).balance.computable).toBe(tail(0).balance.computable - 1);
    // A pause of 4 h is within reach: the balance takes the reading before it.
    expect(tail(240).balance.computable).toBe(tail(0).balance.computable);
  });

  it('without engine counter no stop can have a balance', () => {
    const s = honestCycles(truck({ engine: false }), 4);
    const r = retrospectiveWindow(s.points, OPTS);
    expect(r.hasEngineCounter).toBe(false);
    expect(r.balance.notApplicable).toBe(r.stops.evaluable);
    expect(r.balance.computable).toBe(0);
  });

  it('the control: honest stops without a drop are never confirmed', () => {
    const r = retrospectiveWindow(honestCycles(truck(), 4).points, OPTS);
    expect(r.controlNoDrop.stops).toBeGreaterThan(0);
    expect(r.controlNoDrop.confirmed).toBe(0);
  });

  it('counts the deviations by status', () => {
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    // Solo mira las desviaciones de la serie: las simulaciones no aportan y son lo caro.
    const r = retrospectiveWindow(s.points, { ...OPTS, simulate: false });
    expect(r.deviations).toEqual({ confirmed: 1, unconfirmed: 0, discarded: 0 });
    expect(r.candidates.total).toBe(1);
    expect(r.candidates.lateRecovery).toBe(0);
  });

  it('a real refuel is sustained an hour later', () => {
    const r = retrospectiveWindow(honestCycles(truck(), 4).points, OPTS);
    expect(r.refuels.detected).toBe(4);
    expect(r.refuels.withLaterData).toBeGreaterThan(0);
    expect(r.refuels.notSustained).toBe(0);
  });

  it('a rise that is gone an hour later is not counted as a refuel', () => {
    const rise = Array.from({ length: 20 }, (_, i) => (i >= 5 ? 10 : 0));
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32).stop(20, { noise: rise }).drive(240, 70, 32);
    const r = retrospectiveWindow(s.points, { ...OPTS, simulate: false });
    expect(r.refuels.detected).toBe(5);
    expect(r.refuels.notCounted).toBe(1);
    expect(r.refuels.notSustained).toBe(0);
    // As the method was before: it counted, and the retrospective saw it was not sustained.
    const before = retrospectiveWindow(s.points, {
      ...OPTS,
      simulate: false,
      validateSmallRises: false,
    });
    expect(before.refuels.detected).toBe(6);
    expect(before.refuels.notCounted).toBe(0);
    expect(before.refuels.notSustained).toBe(1);
    expect(before.refuels.notSustainedSmall).toBe(1);
  });

  it('a candidate whose level comes back 30 to 90 min later is a late recovery', () => {
    const drop = Array.from({ length: 30 }, (_, i) => (i >= 20 ? -8 : 0));
    const s = honestCycles(truck(), 4);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(30, { noise: drop })
      .drive(240, 70, 32, (i) => (i < 35 ? -8 : 0));
    const before = retrospectiveWindow(s.points, {
      ...OPTS,
      simulate: false,
      lateRecovery: false,
    });
    expect(before.candidates.total).toBe(1);
    expect(before.candidates.withLaterData).toBe(1);
    expect(before.candidates.lateRecovery).toBe(1);
    expect(before.candidates.lateRecoveryAcrossRefuel).toBe(0);
    expect(retrospectiveWindow(s.points, { ...OPTS, simulate: false }).candidates.total).toBe(0);
  });

  it('a level that comes back with a refuel inside the 90 min is counted apart', () => {
    const drop = Array.from({ length: 30 }, (_, i) => (i >= 20 ? -8 : 0));
    const s = honestCycles(truck(), 4);
    s.refuel(560)
      .drive(240, 70, 32)
      .stop(30, { noise: drop })
      .drive(40, 70, 32, () => -8)
      .refuel(300)
      .drive(240, 70, 32);
    const r = retrospectiveWindow(s.points, { ...OPTS, simulate: false });
    expect(r.candidates.total).toBe(1);
    expect(r.candidates.lateRecovery).toBe(1);
    expect(r.candidates.lateRecoveryAcrossRefuel).toBe(1);
  });

  it('simulates extractions in litres on clean stops and runs the whole method', () => {
    const r = retrospectiveWindow(honestCycles(truck(), 5).points, OPTS);
    expect(r.simulations.map((x) => x.liters)).toEqual([30, 50, 80]);
    for (const sim of r.simulations) {
      expect(sim.stops).toBeGreaterThan(0);
      expect(sim.stops).toBeLessThanOrEqual(10);
      expect(
        sim.confirmed +
          sim.discarded +
          sim.notCandidate +
          sim.noData +
          sim.refuelNearby +
          sim.unverifiedCalibration +
          sim.other,
      ).toBe(sim.stops);
    }
    const big = r.simulations.find((x) => x.liters === 80);
    expect(big?.confirmed).toBeGreaterThan(0);
  });

  it('with an unverified calibration nothing is confirmed, and it says how many would be', () => {
    const s = honestCycles(truck(), 2);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    const r = retrospectiveWindow(s.points, { declaredCapacityL: 760 });
    expect(r.calibrationSource).toBe('declared');
    expect(r.calibrationVerified).toBe(false);
    expect(r.drivingLitersPerPoint).toBeLessThan(6);
    expect(r.deviations.confirmed).toBe(0);
    expect(r.deviations.unconfirmed).toBe(1);
    expect(r.controlNoDrop.confirmed).toBe(0);
    expect(r.balance.notApplicable).toBe(0);
    const big = r.simulations.find((x) => x.liters === 80);
    expect(big?.confirmed).toBe(0);
    expect(big?.unverifiedCalibration).toBeGreaterThan(0);
  });

  it('without calibration it simulates in level points', () => {
    const s = honestCycles(truck({ engine: false }), 4);
    const r = retrospectiveWindow(s.points, { declaredCapacityL: null });
    expect(r.litersPerPoint).toBeNull();
    expect(r.simulations.map((x) => x.points)).toEqual([6, 10, 15]);
    expect(r.simulations.every((x) => x.liters == null && x.confirmed === 0)).toBe(true);
  });

  it('can skip the simulations', () => {
    const r = retrospectiveWindow(honestCycles(truck(), 4).points, { ...OPTS, simulate: false });
    expect(r.simulations).toEqual([]);
  });

  it('a window without level says so and counts nothing', () => {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 200, withLevel: false });
    s.drive(60).stop(30).drive(60);
    const r = retrospectiveWindow(s.points, OPTS);
    expect(r.hasLevel).toBe(false);
    expect(r.stops.evaluable).toBe(0);
    expect(r.simulations).toEqual([]);
  });
});

describe('sum of retrospectives', () => {
  it('adds the windows and the simulations of the same size', () => {
    const a = retrospectiveWindow(honestCycles(truck(), 4).points, OPTS);
    const s = honestCycles(truck(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    const b = retrospectiveWindow(s.points, OPTS);
    const total = sumRetrospectives([a, b]);
    expect(total.windows).toBe(2);
    expect(total.windowsWithLevel).toBe(2);
    expect(total.windowsWithEngineCounter).toBe(2);
    expect(total.windowsWithCalibration).toBe(2);
    expect(total.windowsWithVerifiedCalibration).toBe(2);
    expect(total.stops.evaluable).toBe(a.stops.evaluable + b.stops.evaluable);
    expect(total.balance.computable).toBe(a.balance.computable + b.balance.computable);
    expect(total.deviations.confirmed).toBe(1);
    const sim80 = total.simulations.find((x) => x.liters === 80);
    const a80 = a.simulations.find((x) => x.liters === 80);
    const b80 = b.simulations.find((x) => x.liters === 80);
    expect(sim80?.stops).toBe((a80?.stops ?? 0) + (b80?.stops ?? 0));
    // Dos retrospectivas completas: en CI tarda más que el límite por defecto de 5 s.
  }, 30_000);

  it('an empty list sums to zero', () => {
    const total = sumRetrospectives([]);
    expect(total.windows).toBe(0);
    expect(total.simulations).toEqual([]);
  });
});
