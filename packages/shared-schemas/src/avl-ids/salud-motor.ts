/**
 * Lecturas CAN de la salud del motor que usa Booster Fleet. No pasan por
 * `interpret()`: se leen de `telemetria_puntos.io_data`.
 *
 * El significado se dedujo de los valores que llegan a prod (2026-12-22): 111
 * va de 0 a 100 y 115 se estabiliza entre 80 y 100 °C en décimas de grado.
 */
export const AVL_ID_SALUD_MOTOR = {
  /** Nivel de AdBlue, en %. */
  ADBLUE_PCT: 111,
  /** Temperatura del motor, en décimas de °C. */
  TEMPERATURA_MOTOR: 115,
} as const;
