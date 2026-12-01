import { type AnyColumn, type SQL, and, eq, isNull } from 'drizzle-orm';
import { assignments, trips } from './schema.js';

/**
 * La asignación de un viaje (ADR-095 §4, migración 0099).
 *
 * Un viaje puede acumular más de una fila en `asignaciones`: cuando el
 * transportista desiste, la suya queda cancelada y marcada como sustituida
 * (`sustituida_en`), y la carga recibe otra al encontrar reemplazo. La
 * asignación del viaje es la única que no fue sustituida.
 *
 * Ninguna consulta compara `asignaciones.viaje_id` a mano: usa una de estas
 * dos expresiones, y `asignacion-del-viaje.guardian.test.ts` lo comprueba.
 */

/** La asignación no fue sustituida: es la del viaje. */
export const asignacionVigente: SQL = isNull(assignments.sustituidaEn);

/**
 * Del viaje a su asignación, o una lista de asignaciones con datos de su
 * viaje: deja fuera las sustituidas. `viaje` es el id del viaje o la columna
 * que lo trae (`trips.id` por defecto).
 */
export function asignacionDelViaje(viaje: string | AnyColumn | SQL = trips.id): SQL {
  const condicion = and(eq(assignments.tripId, viaje), asignacionVigente);
  if (!condicion) {
    throw new Error('asignacionDelViaje: condición vacía');
  }
  return condicion;
}

/**
 * De una asignación ya identificada (por su id, su ruta, su enlace de
 * seguimiento o su liquidación) a su viaje. No filtra: la fila ya está elegida.
 */
export function viajeDeLaAsignacion(viaje: AnyColumn = trips.id): SQL {
  return eq(viaje, assignments.tripId);
}
