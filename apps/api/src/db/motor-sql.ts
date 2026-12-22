import {
  AVL_ID,
  AVL_ID_CAN,
  MOTOR_CARGA_12V_MV,
  MOTOR_CARGA_24V_MV,
  MOTOR_VELOCIDAD_MOVIMIENTO_KMH,
} from '@booster-ai/shared-schemas';
import { type SQL, sql } from 'drizzle-orm';

/**
 * La regla «motor en marcha» de `resolverEstadoMotor` escrita en SQL, para
 * contar tiempo en la base sin traer los puntos al api. El test de integración
 * de la actividad compara las dos.
 */

/** Un IO numérico de `t.io_data`, o null si falta o no es un número. */
export function ioNumerico(id: number): SQL {
  const clave = sql.raw(`'${id}'`);
  return sql`CASE WHEN t.io_data ->> ${clave} ~ '^[0-9]+(\\.[0-9]+)?$' THEN (t.io_data ->> ${clave})::numeric END`;
}

/** Columnas `rpm`, `ignicion` y `mv` de `telemetria_puntos t`. */
export const columnasMotor = sql`
  ${ioNumerico(AVL_ID_CAN.CAN_ENGINE_RPM)} AS rpm,
  ${ioNumerico(AVL_ID.IGNITION)} AS ignicion,
  ${ioNumerico(AVL_ID.EXTERNAL_VOLTAGE)} AS mv`;

const cargando = sql`coalesce(
  (mv BETWEEN ${MOTOR_CARGA_24V_MV} AND 32000) OR (mv >= ${MOTOR_CARGA_12V_MV} AND mv < 18000),
  false
)`;

/** Si el motor anda en un punto con `columnasMotor` y `velocidad`. Nunca null. */
export const motorAndando = sql`CASE
  WHEN rpm > 0 AND (ignicion IS DISTINCT FROM 0 OR ${cargando}) THEN true
  WHEN velocidad > ${MOTOR_VELOCIDAD_MOVIMIENTO_KMH} THEN true
  WHEN ignicion = 0 THEN false
  ELSE ${cargando}
END`;
