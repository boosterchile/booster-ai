import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  type PuntoVelocidad,
  VENTANA_POSTERIOR_MS,
  VENTANA_PREVIA_MS,
} from './clasificar-choque.js';

type Db = NodePgDatabase<Record<string, unknown>>;

/**
 * Cuánto después del impacto se leen puntos. Más que la ventana de
 * clasificación: un punto pasada la ventana prueba que el equipo siguió
 * reportando.
 */
const LECTURA_POSTERIOR_MS = VENTANA_POSTERIOR_MS + 120_000;

/**
 * Puntos de `telemetria_puntos` del equipo alrededor del impacto, como
 * offsets en ms respecto del impacto. Incluye los registros de traza del
 * choque, que entran por el camino normal de records. Solo puntos con
 * posición GPS: sin satélites la velocidad viene en 0 y parecería una
 * detención.
 */
export async function leerPuntosAlrededor(opts: {
  db: Db;
  imei: string;
  impactoMs: number;
}): Promise<PuntoVelocidad[]> {
  const desde = new Date(opts.impactoMs - VENTANA_PREVIA_MS).toISOString();
  const hasta = new Date(opts.impactoMs + LECTURA_POSTERIOR_MS).toISOString();
  const result = await opts.db.execute<{
    ts_ms: string | number;
    velocidad_kmh: number | null;
  }>(sql`
    SELECT (extract(epoch FROM timestamp_device) * 1000)::bigint AS ts_ms, velocidad_kmh
    FROM telemetria_puntos
    WHERE imei = ${opts.imei}
      AND timestamp_device >= ${desde}::timestamptz
      AND timestamp_device <= ${hasta}::timestamptz
      AND velocidad_kmh IS NOT NULL
      AND satelites > 0
    ORDER BY timestamp_device
  `);

  const puntos: PuntoVelocidad[] = [];
  for (const row of result.rows) {
    const tsMs = Number(row.ts_ms);
    const speedKmh = row.velocidad_kmh === null ? Number.NaN : Number(row.velocidad_kmh);
    if (Number.isFinite(tsMs) && Number.isFinite(speedKmh)) {
      puntos.push({ offsetMs: tsMs - opts.impactoMs, speedKmh });
    }
  }
  return puntos;
}

/** Patente del vehículo, por id si el gateway lo resolvió y si no por IMEI. */
export async function leerPatente(opts: {
  db: Db;
  vehicleId: string | null;
  imei: string;
}): Promise<string | null> {
  const result = opts.vehicleId
    ? await opts.db.execute<{ patente: string }>(sql`
        SELECT patente FROM vehiculos WHERE id = ${opts.vehicleId} LIMIT 1
      `)
    : await opts.db.execute<{ patente: string }>(sql`
        SELECT patente FROM vehiculos WHERE teltonika_imei = ${opts.imei} LIMIT 1
      `);
  return result.rows[0]?.patente ?? null;
}
