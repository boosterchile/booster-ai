import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PuntoBloqueo } from './clasificar-bloqueo-gps.js';
import { ESPERA_BLOQUEO_MS } from './procesar-bloqueo-gps.js';

type Db = NodePgDatabase<Record<string, unknown>>;

/**
 * Puntos de `telemetria_puntos` del equipo posteriores al evento de
 * bloqueo, como offsets en ms respecto del evento. Lee hasta el fin de la
 * espera: un punto pasada la ventana de 5 minutos prueba que el equipo
 * siguió reportando.
 */
export async function leerPuntosTrasBloqueo(opts: {
  db: Db;
  imei: string;
  eventoMs: number;
}): Promise<PuntoBloqueo[]> {
  const desde = new Date(opts.eventoMs).toISOString();
  const hasta = new Date(opts.eventoMs + ESPERA_BLOQUEO_MS).toISOString();
  const result = await opts.db.execute<FilaPuntoBloqueo>(sql`
    SELECT (extract(epoch FROM timestamp_device) * 1000)::bigint AS ts_ms,
           event_io_id,
           io_data->>'318' AS io318,
           io_data->>'239' AS ignicion,
           satelites,
           latitud,
           longitud
    FROM telemetria_puntos
    WHERE imei = ${opts.imei}
      AND timestamp_device > ${desde}::timestamptz
      AND timestamp_device <= ${hasta}::timestamptz
    ORDER BY timestamp_device
  `);

  const puntos: PuntoBloqueo[] = [];
  for (const row of result.rows) {
    const punto = filaAPunto(row, opts.eventoMs);
    if (punto) {
      puntos.push(punto);
    }
  }
  return puntos;
}

/** Una fila de la consulta, tal como la entrega `pg` (numeric y bigint como texto). */
export type FilaPuntoBloqueo = {
  ts_ms: string | number;
  event_io_id: number | null;
  io318: string | null;
  ignicion: string | null;
  satelites: number | null;
  latitud: string | number | null;
  longitud: string | number | null;
};

/** Convierte una fila en un punto relativo al evento; null si la hora no sirve. */
export function filaAPunto(row: FilaPuntoBloqueo, eventoMs: number): PuntoBloqueo | null {
  const tsMs = Number(row.ts_ms);
  if (!Number.isFinite(tsMs)) {
    return null;
  }
  const ignicion = numeroONull(row.ignicion);
  return {
    offsetMs: tsMs - eventoMs,
    eventIoId: row.event_io_id ?? 0,
    io318: numeroONull(row.io318),
    ignicion: ignicion === null ? null : ignicion === 1,
    satelites: row.satelites ?? 0,
    latitud: numeroONull(row.latitud) ?? 0,
    longitud: numeroONull(row.longitud) ?? 0,
  };
}

function numeroONull(valor: string | number | null): number | null {
  if (valor === null || valor === '') {
    return null;
  }
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}
