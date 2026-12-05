import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { FuelPoint } from './types.js';

/**
 * A real month of a truck that sends the level and no engine counter, with no
 * registered loads (3 Nov to 3 Dec 2026, 68,669 readings). Anonymised: the
 * latitude is mirrored and the longitude shifted by a constant, which keeps
 * every distance; the file carries no plate, company or device.
 */
interface Packed {
  t0: number;
  dt: number[];
  lat: (number | null)[];
  lng: (number | null)[];
  v: (number | null)[];
  n: (number | null)[];
}

function unpackDeltas(deltas: readonly (number | null)[]): (number | null)[] {
  let previous = 0;
  return deltas.map((d) => {
    if (d == null) {
      return null;
    }
    previous += d;
    return previous / 1e7;
  });
}

export function levelOnlyTruckPoints(): FuelPoint[] {
  const file = new URL('./fixtures/camion-solo-nivel.json.gz', import.meta.url);
  const packed = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as Packed;
  const lat = unpackDeltas(packed.lat);
  const lng = unpackDeltas(packed.lng);
  let tMs = packed.t0;
  return packed.v.map((speedKmh, i) => {
    if (i > 0) {
      tMs += packed.dt[i - 1] as number;
    }
    const level = packed.n[i] ?? null;
    return {
      tMs,
      lat: lat[i] ?? null,
      lng: lng[i] ?? null,
      speedKmh,
      levelPct: level != null && level >= 0 && level <= 100 ? level : null,
      engineFuelL: null,
    };
  });
}
