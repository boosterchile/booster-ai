import {
  ACTIVIDAD_HUECO_MAXIMO_MINUTOS,
  AVL_ID,
  AVL_ID_CAN,
  type ActividadFlota,
  MOTOR_CARGA_12V_MV,
  MOTOR_CARGA_24V_MV,
  MOTOR_VELOCIDAD_MOVIMIENTO_KMH,
  RALENTI_MINUTOS_MINIMOS,
  VENTANA_ACTIVIDAD_DIAS,
} from '@booster-ai/shared-schemas';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { type ManejoFlota, leerManejoFlota } from './manejo-flota.js';

/**
 * Actividad de cada camión de la empresa en los últimos 7 días
 * (`.specs/aprovechar-teltonika`). La cuenta la base: con ~25.000 puntos por
 * camión y semana, traerlos al api gastaría memoria sin necesidad.
 */

const MS_DIA = 86_400_000;

const filaSchema = z.object({
  vehiculo_id: z.string().uuid(),
  patente: z.string(),
  /** Puntos que dicen si el motor andaba o no. */
  puntos: z.coerce.number(),
  segundos_motor: z.coerce.number(),
  segundos_ralenti: z.coerce.number(),
  detenciones: z.coerce.number(),
  segundos_mayor: z.coerce.number(),
});

/** Un IO numérico de `io_data`, o null si falta o no es un número. */
function io(id: number): SQL {
  const clave = sql.raw(`'${id}'`);
  return sql`CASE WHEN t.io_data ->> ${clave} ~ '^[0-9]+(\\.[0-9]+)?$' THEN (t.io_data ->> ${clave})::numeric END`;
}

/**
 * Si el motor anda en cada punto. Es la regla de `resolverEstadoMotor`
 * (estado «en_marcha») escrita en SQL; el test de integración compara las dos.
 */
const motorAndando = sql`CASE
  WHEN rpm > 0 AND (ignicion IS DISTINCT FROM 0 OR cargando) THEN true
  WHEN velocidad > ${MOTOR_VELOCIDAD_MOVIMIENTO_KMH} THEN true
  WHEN ignicion = 0 THEN false
  ELSE cargando
END`;

export async function leerActividadFlota(opts: {
  db: Db;
  empresaId: string;
  ahora: Date;
}): Promise<ActividadFlota> {
  const hasta = opts.ahora;
  const desde = new Date(hasta.getTime() - VENTANA_ACTIVIDAD_DIAS * MS_DIA);
  const hueco = sql`make_interval(mins => ${ACTIVIDAD_HUECO_MAXIMO_MINUTOS}::int)`;

  const ventana = { db: opts.db, empresaId: opts.empresaId, desde, hasta };
  const [manejo, { rows }]: [ManejoFlota, { rows: unknown[] }] = await Promise.all([
    leerManejoFlota(ventana),
    opts.db.execute(sql`
    WITH flota AS (
      SELECT id, patente FROM vehiculos
      WHERE empresa_id = ${opts.empresaId}
        AND teltonika_imei IS NOT NULL
        AND estado_vehiculo <> 'retirado'
    ), crudos AS MATERIALIZED (
      SELECT t.vehiculo_id, t.id, t.timestamp_device AS ts, t.velocidad_kmh AS velocidad,
        ${io(AVL_ID_CAN.CAN_ENGINE_RPM)} AS rpm,
        ${io(AVL_ID.IGNITION)} AS ignicion,
        ${io(AVL_ID.EXTERNAL_VOLTAGE)} AS mv
      FROM telemetria_puntos t
      JOIN flota ON flota.id = t.vehiculo_id
      WHERE t.timestamp_device >= ${desde.toISOString()}::timestamptz
        AND t.timestamp_device <= ${hasta.toISOString()}::timestamptz
    ), cargas AS (
      SELECT *, coalesce(
        (mv BETWEEN ${MOTOR_CARGA_24V_MV} AND 32000) OR (mv >= ${MOTOR_CARGA_12V_MV} AND mv < 18000),
        false
      ) AS cargando
      FROM crudos
    ), motor AS (
      SELECT vehiculo_id, id, ts, velocidad, ignicion, ${motorAndando} AS andando,
        lead(ts) OVER w AS siguiente
      FROM cargas
      WINDOW w AS (PARTITION BY vehiculo_id ORDER BY ts, id)
    ), duracion AS (
      SELECT *,
        andando AND coalesce(velocidad <= ${MOTOR_VELOCIDAD_MOVIMIENTO_KMH}, false) AS ralenti,
        CASE WHEN siguiente - ts <= ${hueco}
          THEN extract(epoch FROM siguiente - ts) ELSE 0 END AS segundos,
        lag(ts) OVER w AS anterior
      FROM motor
      WINDOW w AS (PARTITION BY vehiculo_id ORDER BY ts, id)
    ), marcados AS (
      SELECT *, lag(ralenti) OVER (PARTITION BY vehiculo_id ORDER BY ts, id) AS ralenti_anterior
      FROM duracion
    ), numerados AS (
      SELECT *, count(*) FILTER (
        WHERE ralenti AND (ralenti_anterior IS NOT TRUE OR ts - anterior > ${hueco})
      ) OVER (PARTITION BY vehiculo_id ORDER BY ts, id ROWS UNBOUNDED PRECEDING) AS detencion
      FROM marcados
    ), detenciones AS (
      SELECT vehiculo_id, sum(segundos) AS segundos
      FROM numerados WHERE ralenti
      GROUP BY vehiculo_id, detencion
      HAVING sum(segundos) >= ${RALENTI_MINUTOS_MINIMOS * 60}
    ), por_camion AS (
      SELECT vehiculo_id, count(*) FILTER (WHERE andando OR ignicion IS NOT NULL) AS puntos,
        sum(segundos) FILTER (WHERE andando) AS segundos_motor
      FROM duracion GROUP BY vehiculo_id
    ), por_detencion AS (
      SELECT vehiculo_id, count(*) AS detenciones, sum(segundos) AS segundos, max(segundos) AS mayor
      FROM detenciones GROUP BY vehiculo_id
    )
    SELECT flota.id AS vehiculo_id, flota.patente,
      coalesce(c.puntos, 0) AS puntos,
      coalesce(c.segundos_motor, 0) AS segundos_motor,
      coalesce(d.segundos, 0) AS segundos_ralenti,
      coalesce(d.detenciones, 0) AS detenciones,
      coalesce(d.mayor, 0) AS segundos_mayor
    FROM flota
    LEFT JOIN por_camion c ON c.vehiculo_id = flota.id
    LEFT JOIN por_detencion d ON d.vehiculo_id = flota.id
    ORDER BY flota.patente
  `),
  ]);

  return {
    desde: desde.toISOString(),
    hasta: hasta.toISOString(),
    vehiculos: z
      .array(filaSchema)
      .parse(rows)
      .map((fila) => ({
        vehiculo_id: fila.vehiculo_id,
        patente: fila.patente,
        ralenti:
          fila.puntos === 0
            ? null
            : {
                horas: horas(fila.segundos_ralenti),
                detenciones: fila.detenciones,
                mayor_minutos: Math.round(fila.segundos_mayor / 60),
                horas_motor: horas(fila.segundos_motor),
              },
        manejo: manejo.porVehiculo.get(fila.vehiculo_id) ?? null,
        manejo_por_conductor: manejo.porConductor.get(fila.vehiculo_id) ?? [],
      })),
  };
}

function horas(segundos: number): number {
  return Math.round(segundos / 360) / 10;
}
