/**
 * Clasificación de un choque detectado por el equipo (IO 247).
 *
 * Regla (.specs/alerta-choque-sin-ruido): un choque vale alerta P0 y aviso
 * al cliente solo si el camión venía andando y quedó detenido, o si venía
 * andando y dejó de reportar. Todo lo demás (siguió su marcha, o ya estaba
 * detenido) queda por revisar: alerta de menor prioridad, sin aviso, que
 * se decide recién al agotar la espera.
 *
 * El pico de G no decide: en los eventos reales medidos no separó nada, y
 * un registro sin acelerómetro da pico 0.
 *
 * Funciones puras; la espera y la lectura de puntos viven en
 * `procesar-choque.ts`.
 */

export type ClasificacionChoque = 'choque_probable' | 'sin_datos_posteriores' | 'por_revisar';

/** Velocidad en km/h desde la que se considera que el camión venía andando. */
export const VELOCIDAD_EN_MARCHA_KMH = 10;
/** Velocidad en km/h hasta la que se considera que quedó detenido. */
export const VELOCIDAD_DETENIDO_KMH = 5;
/** Ventana tras el impacto en la que se mira si quedó detenido. */
export const VENTANA_POSTERIOR_MS = 10_000;
/** Ventana previa al impacto que cuenta para «venía andando». */
export const VENTANA_PREVIA_MS = 10_000;

/** Un punto de telemetría relativo al impacto (negativo = antes). */
export interface PuntoVelocidad {
  offsetMs: number;
  speedKmh: number;
}

/**
 * Velocidad con la que venía el camión: el máximo entre el registro del
 * impacto y los puntos de los 10 s previos. El GPS puede marcar ya la
 * frenada en el registro del impacto.
 */
export function velocidadAntesDelImpacto(
  velocidadImpactoKmh: number,
  puntos: readonly PuntoVelocidad[],
): number {
  let max = velocidadImpactoKmh;
  for (const punto of puntos) {
    if (punto.offsetMs <= 0 && punto.offsetMs >= -VENTANA_PREVIA_MS && punto.speedKmh > max) {
      max = punto.speedKmh;
    }
  }
  return max;
}

/** Velocidad mínima en la ventana posterior al impacto; null si no hay puntos. */
export function velocidadMinimaPosterior(puntos: readonly PuntoVelocidad[]): number | null {
  let min: number | null = null;
  for (const punto of puntos) {
    if (punto.offsetMs > 0 && punto.offsetMs <= VENTANA_POSTERIOR_MS) {
      min = min === null ? punto.speedKmh : Math.min(min, punto.speedKmh);
    }
  }
  return min;
}

/**
 * Clasifica con los puntos disponibles. Devuelve null mientras convenga
 * esperar más puntos; con `esperaAgotada` siempre decide.
 *
 * Antes de agotar la espera solo se adelanta `choque_probable`, que no
 * cambia con más datos. `por_revisar` no se adelanta: los registros de la
 * traza (los 10 s previos y los 9 s siguientes, uno por segundo) llegan
 * hasta 105 s después que el registro del impacto, y con ellos un «siguió
 * andando» o un «estaba detenido» puede pasar a ser una detención.
 */
export function clasificarChoque(opts: {
  velocidadAntesKmh: number;
  posteriores: readonly PuntoVelocidad[];
  esperaAgotada: boolean;
}): ClasificacionChoque | null {
  const veniaAndando = opts.velocidadAntesKmh >= VELOCIDAD_EN_MARCHA_KMH;
  const posteriores = opts.posteriores
    .filter((punto) => punto.offsetMs > 0)
    .sort((a, b) => a.offsetMs - b.offsetMs);
  const enVentana = posteriores.filter((punto) => punto.offsetMs <= VENTANA_POSTERIOR_MS);
  const primeroDespues = posteriores.find((punto) => punto.offsetMs > VENTANA_POSTERIOR_MS);

  if (veniaAndando && enVentana.some((punto) => punto.speedKmh <= VELOCIDAD_DETENIDO_KMH)) {
    return 'choque_probable';
  }
  if (!opts.esperaAgotada) {
    return null;
  }
  if (!veniaAndando) {
    return 'por_revisar';
  }
  if (primeroDespues) {
    // El equipo siguió reportando pasada la ventana. Si la ventana quedó
    // vacía, decide el primer punto que llegó después.
    if (enVentana.length === 0 && primeroDespues.speedKmh <= VELOCIDAD_DETENIDO_KMH) {
      return 'choque_probable';
    }
    return 'por_revisar';
  }
  // Venía andando y no hay ningún punto pasada la ventana: el equipo dejó
  // de reportar tras el golpe.
  return 'sin_datos_posteriores';
}

/** True si la clasificación vale alerta P0 y aviso al cliente. */
export function avisaAlCliente(clasificacion: ClasificacionChoque): boolean {
  return clasificacion !== 'por_revisar';
}
