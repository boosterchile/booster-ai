import {
  ACTIVIDAD_HUECO_MAXIMO_MINUTOS,
  ADBLUE_ALERTA_PCT,
  AVL_ID_SALUD_MOTOR,
  type Adblue,
  TEMPERATURA_MOTOR_ALERTA_C,
  TEMPERATURA_MOTOR_ALERTA_MINUTOS,
  type TemperaturaMotor,
} from '@booster-ai/shared-schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { ioNumerico } from '../db/motor-sql.js';

/**
 * Temperatura del motor y AdBlue de cada camión, para las alertas de Booster
 * Fleet (`.specs/aprovechar-teltonika`, entrega 5).
 */

/** Una lectura mayor es una falla del bus, no un motor caliente. */
const TEMPERATURA_IMPOSIBLE_C = 150;
/** Lecturas de AdBlue que entran en la mediana. */
const LECTURAS_ADBLUE = 10;

const filaSchema = z.object({
  vehiculo_id: z.string().uuid(),
  temperatura: z.coerce.number().nullable(),
  temperatura_en: z.coerce.date().nullable(),
  episodios: z.coerce.number(),
  maxima: z.coerce.number().nullable(),
  ultimo_en: z.coerce.date().nullable(),
  adblue: z.coerce.number().nullable(),
  adblue_en: z.coerce.date().nullable(),
});

export type AlertasMotor = Map<
  string,
  { temperaturaMotor: TemperaturaMotor | null; adblue: Adblue | null }
>;

export async function leerAlertasMotor(opts: {
  db: Db;
  empresaId: string;
  desde: Date;
  hasta: Date;
}): Promise<AlertasMotor> {
  const hueco = sql`make_interval(mins => ${ACTIVIDAD_HUECO_MAXIMO_MINUTOS}::int)`;
  const { rows }: { rows: unknown[] } = await opts.db.execute(sql`
    WITH flota AS (
      SELECT id FROM vehiculos
      WHERE empresa_id = ${opts.empresaId}
        AND teltonika_imei IS NOT NULL
        AND estado_vehiculo <> 'retirado'
    ), crudos AS MATERIALIZED (
      SELECT t.vehiculo_id, t.id, t.timestamp_device AS ts,
        ${ioNumerico(AVL_ID_SALUD_MOTOR.TEMPERATURA_MOTOR)} AS temperatura,
        ${ioNumerico(AVL_ID_SALUD_MOTOR.ADBLUE_PCT)} AS adblue
      FROM telemetria_puntos t
      JOIN flota ON flota.id = t.vehiculo_id
      WHERE t.timestamp_device >= ${opts.desde.toISOString()}::timestamptz
        AND t.timestamp_device <= ${opts.hasta.toISOString()}::timestamptz
    ), temperaturas AS (
      SELECT vehiculo_id, id, ts, temperatura,
        temperatura > ${TEMPERATURA_MOTOR_ALERTA_C * 10} AS alta
      FROM crudos
      WHERE temperatura <= ${TEMPERATURA_IMPOSIBLE_C * 10}
    ), marcadas AS (
      SELECT *, lag(alta) OVER w AS alta_anterior, lag(ts) OVER w AS anterior
      FROM temperaturas
      WINDOW w AS (PARTITION BY vehiculo_id ORDER BY ts, id)
    ), numeradas AS (
      SELECT *, count(*) FILTER (
        WHERE alta AND (alta_anterior IS NOT TRUE OR ts - anterior > ${hueco})
      ) OVER (PARTITION BY vehiculo_id ORDER BY ts, id ROWS UNBOUNDED PRECEDING) AS tramo
      FROM marcadas
    ), episodios AS (
      SELECT vehiculo_id, max(temperatura) AS maxima, max(ts) AS termino
      FROM numeradas WHERE alta
      GROUP BY vehiculo_id, tramo
      HAVING max(ts) - min(ts) >= make_interval(mins => ${TEMPERATURA_MOTOR_ALERTA_MINUTOS}::int)
    ), por_temperatura AS (
      SELECT DISTINCT ON (vehiculo_id) vehiculo_id, temperatura, ts
      FROM temperaturas ORDER BY vehiculo_id, ts DESC, id DESC
    ), por_episodio AS (
      SELECT vehiculo_id, count(*) AS episodios, max(maxima) AS maxima, max(termino) AS ultimo_en
      FROM episodios GROUP BY vehiculo_id
    ), por_adblue AS (
      SELECT vehiculo_id, percentile_disc(0.5) WITHIN GROUP (ORDER BY adblue) AS adblue,
        max(ts) AS adblue_en
      FROM (
        SELECT vehiculo_id, ts, adblue,
          row_number() OVER (PARTITION BY vehiculo_id ORDER BY ts DESC, id DESC) AS n
        FROM crudos
        WHERE adblue <= 100
      ) lecturas
      WHERE n <= ${LECTURAS_ADBLUE}
      GROUP BY vehiculo_id
    )
    SELECT flota.id AS vehiculo_id,
      t.temperatura, t.ts AS temperatura_en,
      coalesce(e.episodios, 0) AS episodios, e.maxima, e.ultimo_en,
      a.adblue, a.adblue_en
    FROM flota
    LEFT JOIN por_temperatura t ON t.vehiculo_id = flota.id
    LEFT JOIN por_episodio e ON e.vehiculo_id = flota.id
    LEFT JOIN por_adblue a ON a.vehiculo_id = flota.id
  `);

  return new Map(
    z
      .array(filaSchema)
      .parse(rows)
      .map((fila) => [
        fila.vehiculo_id,
        {
          temperaturaMotor:
            fila.temperatura === null || fila.temperatura_en === null
              ? null
              : {
                  episodios: fila.episodios,
                  maxima_c: fila.maxima === null ? null : fila.maxima / 10,
                  ultimo_en: fila.ultimo_en?.toISOString() ?? null,
                  actual_c: fila.temperatura / 10,
                  leido_en: fila.temperatura_en.toISOString(),
                },
          adblue:
            fila.adblue === null || fila.adblue_en === null
              ? null
              : {
                  pct: fila.adblue,
                  leido_en: fila.adblue_en.toISOString(),
                  bajo: fila.adblue < ADBLUE_ALERTA_PCT,
                },
        },
      ]),
  );
}
