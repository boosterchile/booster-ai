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

/** Con menos kilómetros que estos, «cada 100 km» exagera un evento suelto. */
export const MANEJO_KM_MINIMOS = 50;

export const manejoSchema = z.object({
  /** Kilómetros de la ventana, sumados desde la velocidad GPS. */
  km: z.number().nonnegative(),
  aceleraciones_bruscas: z.number().int().nonnegative(),
  frenados_bruscos: z.number().int().nonnegative(),
  curvas_bruscas: z.number().int().nonnegative(),
  /** Veces que superó el límite de velocidad configurado en el equipo. */
  excesos_velocidad: z.number().int().nonnegative(),
  /** Todos los eventos por cada 100 km. Null bajo `MANEJO_KM_MINIMOS`. */
  eventos_100_km: z.number().nonnegative().nullable(),
});
export type Manejo = z.infer<typeof manejoSchema>;

export const manejoConductorSchema = manejoSchema.extend({
  /** `usuarios.id` del conductor asignado al viaje. */
  conductor_id: z.string().uuid(),
  nombre: z.string(),
});
export type ManejoConductor = z.infer<typeof manejoConductorSchema>;

/** El motor se alerta sobre esta temperatura, sostenida los minutos de abajo (D4). */
export const TEMPERATURA_MOTOR_ALERTA_C = 105;
export const TEMPERATURA_MOTOR_ALERTA_MINUTOS = 5;
/** El AdBlue se alerta bajo este porcentaje (D4). */
export const ADBLUE_ALERTA_PCT = 15;

export const temperaturaMotorSchema = z.object({
  /** Veces que estuvo sobre 105 °C por 5 minutos seguidos o más. */
  episodios: z.number().int().nonnegative(),
  /** La más alta de esos episodios, en °C. Null sin episodios. */
  maxima_c: z.number().nullable(),
  /** Cuándo terminó el último. Null sin episodios. */
  ultimo_en: z.string().nullable(),
  /** La última lectura, en °C, para compararla con el tablero. */
  actual_c: z.number(),
  leido_en: z.string(),
});
export type TemperaturaMotor = z.infer<typeof temperaturaMotorSchema>;

export const adblueSchema = z.object({
  /** Mediana de las últimas lecturas: el equipo a veces manda un valor suelto errado. */
  pct: z.number().min(0).max(100),
  leido_en: z.string(),
  /** Bajo `ADBLUE_ALERTA_PCT`. */
  bajo: z.boolean(),
});
export type Adblue = z.infer<typeof adblueSchema>;

export const actividadVehiculoSchema = z.object({
  vehiculo_id: z.string().uuid(),
  patente: z.string(),
  /** Null si ningún punto de la ventana dice si el motor andaba. */
  ralenti: ralentiVehiculoSchema.nullable(),
  /** Null si el camión no se movió en la ventana. */
  manejo: manejoSchema.nullable(),
  /** Solo los tramos con viaje asignado: sin viaje no se sabe quién conduce. */
  manejo_por_conductor: z.array(manejoConductorSchema),
  // Con default: durante un despliegue la web nueva lee del api anterior.
  /** Null si el camión no envía la temperatura del motor. */
  temperatura_motor: temperaturaMotorSchema.nullable().default(null),
  /** Null si el camión no envía el nivel de AdBlue. */
  adblue: adblueSchema.nullable().default(null),
});
export type ActividadVehiculo = z.infer<typeof actividadVehiculoSchema>;

export const actividadFlotaSchema = z.object({
  desde: z.string(),
  hasta: z.string(),
  vehiculos: z.array(actividadVehiculoSchema),
});
export type ActividadFlota = z.infer<typeof actividadFlotaSchema>;
