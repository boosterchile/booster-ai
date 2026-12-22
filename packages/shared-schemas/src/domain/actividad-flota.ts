import { z } from 'zod';

/**
 * Actividad de los camiones de una flota según su Teltonika
 * (`.specs/aprovechar-teltonika`): el contrato de `GET /booster-fleet/actividad`.
 */

/** Días que cubre la actividad, contados hacia atrás desde ahora. */
export const VENTANA_ACTIVIDAD_DIAS = 7;
/** Desde cuántos minutos seguidos cuenta una detención con el motor andando (D1). */
export const RALENTI_MINUTOS_MINIMOS = 5;
/** Un silencio más largo que este corta la detención y no suma tiempo. */
export const ACTIVIDAD_HUECO_MAXIMO_MINUTOS = 5;

export const ralentiVehiculoSchema = z.object({
  /** Horas detenido con el motor andando, sumando solo detenciones de 5 minutos o más. */
  horas: z.number().nonnegative(),
  detenciones: z.number().int().nonnegative(),
  /** La detención más larga, en minutos. */
  mayor_minutos: z.number().int().nonnegative(),
  /** Horas con el motor andando en la ventana, detenido o en marcha. */
  horas_motor: z.number().nonnegative(),
});
export type RalentiVehiculo = z.infer<typeof ralentiVehiculoSchema>;

export const actividadVehiculoSchema = z.object({
  vehiculo_id: z.string().uuid(),
  patente: z.string(),
  /** Null si ningún punto de la ventana dice si el motor andaba. */
  ralenti: ralentiVehiculoSchema.nullable(),
});
export type ActividadVehiculo = z.infer<typeof actividadVehiculoSchema>;

export const actividadFlotaSchema = z.object({
  desde: z.string(),
  hasta: z.string(),
  vehiculos: z.array(actividadVehiculoSchema),
});
export type ActividadFlota = z.infer<typeof actividadFlotaSchema>;
