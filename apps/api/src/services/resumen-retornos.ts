import {
  type PuntoGeo,
  type ResumenRetornos,
  type ViajeParaRetorno,
  resumirRetornos,
} from '@booster-ai/matching-algorithm';
import { and, eq, isNotNull, ne, or, sql } from 'drizzle-orm';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { vehiculoDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { assignments, trips } from '../db/schema.js';
import { REGION_CENTROIDS_LAT_LNG } from './get-public-tracking.js';

/**
 * Retornos vacíos y kilómetros vacíos evitados del mes en curso para una
 * empresa transportista (`.specs/retornos-vacios/spec.md`).
 *
 * Solo lee. El cálculo es `resumirRetornos`, de `@booster-ai/matching-algorithm`;
 * este servicio trae los viajes y resuelve sus puntos. No toca
 * `factor_matching_aplicado` ni el certificado.
 */

export interface FilaViajeRetorno {
  tripId: string;
  vehicleId: string | null;
  origenAlta: string;
  originLatitude: string | null;
  originLongitude: string | null;
  originRegionCode: string | null;
  destinationLatitude: string | null;
  destinationLongitude: string | null;
  destinationRegionCode: string | null;
  pickedUpAt: Date | null;
  pickupWindowStart: Date | null;
  deliveredAt: Date | null;
}

/**
 * El punto de un extremo del viaje: sus coordenadas si existen y, si falta
 * alguna, el centro de la región. `null` cuando no se conoce ninguno.
 */
export function puntoDelViaje(
  latitud: string | null,
  longitud: string | null,
  codigoRegion: string | null,
): PuntoGeo | null {
  if (latitud !== null && longitud !== null) {
    const lat = Number(latitud);
    const lng = Number(longitud);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }
  if (codigoRegion === null) {
    return null;
  }
  return REGION_CENTROIDS_LAT_LNG[codigoRegion] ?? null;
}

/**
 * De la fila al viaje que entiende el cálculo. El retiro es el registrado al
 * confirmar la recogida y, si todavía no ocurre, el inicio de su ventana.
 * Devuelve `null` si el viaje no tiene camión o no se sabe cuándo retira:
 * no puede ser un retorno ni el viaje siguiente de otro.
 */
export function viajeParaRetorno(fila: FilaViajeRetorno): ViajeParaRetorno | null {
  const retiradoEn = fila.pickedUpAt ?? fila.pickupWindowStart ?? fila.deliveredAt;
  if (!fila.vehicleId || !retiradoEn) {
    return null;
  }
  return {
    viajeId: fila.tripId,
    vehiculoId: fila.vehicleId,
    origen: puntoDelViaje(fila.originLatitude, fila.originLongitude, fila.originRegionCode),
    destino: puntoDelViaje(
      fila.destinationLatitude,
      fila.destinationLongitude,
      fila.destinationRegionCode,
    ),
    retiradoEn,
    entregadoEn: fila.deliveredAt,
    esBoosterSpot: fila.origenAlta === 'marketplace',
  };
}

export async function resumenRetornosDelMes(opts: {
  db: Db;
  transportistaEmpresaId: string;
  ahora: Date;
}): Promise<ResumenRetornos> {
  const { db, transportistaEmpresaId, ahora } = opts;
  // Primer instante del mes en curso, en hora de Santiago.
  const inicioMes = sql`(date_trunc('month', ${ahora.toISOString()}::timestamptz AT TIME ZONE 'America/Santiago') AT TIME ZONE 'America/Santiago')`;
  const retiro = sql`coalesce(${assignments.pickedUpAt}, ${trips.pickupWindowStart})`;

  // Los viajes entregados en el mes y los que esos camiones retiran después:
  // un viaje siguiente siempre retira después de una entrega del mes, así que
  // ambos caen de este lado del inicio del mes.
  const filas: FilaViajeRetorno[] = await db
    .select({
      tripId: trips.id,
      vehicleId: vehiculoDeAsignacion,
      origenAlta: trips.origenAlta,
      originLatitude: trips.originLatitude,
      originLongitude: trips.originLongitude,
      originRegionCode: trips.originRegionCode,
      destinationLatitude: trips.destinationLatitude,
      destinationLongitude: trips.destinationLongitude,
      destinationRegionCode: trips.destinationRegionCode,
      pickedUpAt: assignments.pickedUpAt,
      pickupWindowStart: trips.pickupWindowStart,
      deliveredAt: assignments.deliveredAt,
    })
    .from(assignments)
    .innerJoin(trips, asignacionDelViaje())
    .where(
      and(
        eq(assignments.empresaId, transportistaEmpresaId),
        ne(assignments.status, 'cancelado'),
        isNotNull(vehiculoDeAsignacion),
        or(sql`${assignments.deliveredAt} >= ${inicioMes}`, sql`${retiro} >= ${inicioMes}`),
      ),
    );

  const viajes = filas.map(viajeParaRetorno).filter((v): v is ViajeParaRetorno => v !== null);
  return resumirRetornos(viajes, ahora);
}
