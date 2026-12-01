/**
 * Lee la última posición conocida del camión de un viaje y la compara con el
 * destino (`.specs/viaje-por-fases` §3.1 y §3.3). Es la parte con I/O de
 * `evidencia-entrega.ts`: la usan la confirmación de entrega (para guardar la
 * evidencia) y `GET /assignments/:id/llegada` (para activar el botón).
 *
 * Se llama ANTES de marcar el viaje como entregado: `resolverPosicionEnVivo`
 * corta la posición fuera de `asignado | en_proceso`.
 */

import { config as appConfig } from '../config.js';
import { asignacionDelViaje, viajeDeLaAsignacion } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { vehiculoDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { assignments, trips } from '../db/schema.js';
import {
  type EvidenciaEntrega,
  type PosicionConocida,
  esCamionDetenido,
  evaluarEvidenciaEntrega,
} from './evidencia-entrega.js';
import { coordenadaDe } from './get-public-tracking.js';
import { resolverPosicionEnVivo } from './posicion-en-vivo.js';

/** Antigüedad máxima de una posición para valer como evidencia de la entrega. */
export const VIGENCIA_POSICION_ENTREGA_MS = 5 * 60_000;

export interface PosicionDelCliente {
  lat: number;
  lng: number;
  timestamp: Date;
  speedKmh: number | null;
}

export interface EvidenciaResuelta {
  evidencia: EvidenciaEntrega;
  /** Velocidad bajo el umbral en la posición usada. `false` sin posición. */
  detenido: boolean;
}

export async function resolverEvidenciaEntrega(opts: {
  db: Db;
  tripId: string;
  /**
   * Posición que el teléfono del conductor manda al confirmar o al consultar
   * la llegada. Respaldo de la del servidor; ver la regla más abajo.
   */
  posicionCliente?: PosicionDelCliente | null | undefined;
  ahora?: Date;
}): Promise<EvidenciaResuelta> {
  const { db, tripId } = opts;
  const ahora = opts.ahora ?? new Date();

  // rls-allowlist: viaje ya validado contra el actor por quien llama (entrega bilateral / conductor asignado).
  const rows = await db
    .select({
      assignmentId: assignments.id,
      vehicleId: vehiculoDeAsignacion,
      tripStatus: trips.status,
      destLat: trips.destinationLatitude,
      destLng: trips.destinationLongitude,
    })
    .from(assignments)
    .innerJoin(trips, viajeDeLaAsignacion())
    .where(asignacionDelViaje(tripId))
    .limit(1);
  const row = rows[0];

  let posicion: PosicionConocida | null = null;
  if (row?.vehicleId) {
    const live = await resolverPosicionEnVivo({
      db,
      assignmentId: row.assignmentId,
      vehicleId: row.vehicleId,
      tripStatus: row.tripStatus,
      nowMs: ahora.getTime(),
    });
    const ultimo = live.pings[0];
    if (ultimo && live.source) {
      posicion = {
        lat: ultimo.latitude,
        lng: ultimo.longitude,
        timestamp: ultimo.timestamp,
        fuente: live.source === 'teltonika' ? 'teltonika' : 'movil',
        speedKmh: ultimo.speedKmh,
      };
    }
  }

  // La posición que manda el teléfono vale cuando el servidor no tiene una
  // vigente, o cuando la del servidor también viene del teléfono y es más
  // vieja (el reporte se espacia; la pantalla ya conoce el punto siguiente).
  // La del equipo del camión no se reemplaza nunca.
  const cliente = opts.posicionCliente ?? null;
  if (cliente) {
    const vigente =
      posicion !== null &&
      ahora.getTime() - posicion.timestamp.getTime() <= VIGENCIA_POSICION_ENTREGA_MS;
    const masNuevaQueLaDelTelefono =
      posicion !== null &&
      posicion.fuente === 'movil' &&
      cliente.timestamp.getTime() > posicion.timestamp.getTime();
    if (!vigente || masNuevaQueLaDelTelefono) {
      posicion = { ...cliente, fuente: 'movil' };
    }
  }

  const evidencia = evaluarEvidenciaEntrega({
    posicion,
    destino: row ? coordenadaDe(row.destLat, row.destLng) : null,
    radioM: appConfig.GEOFENCE_ENTREGA_RADIUS_M,
    ahora,
    vigenciaMs: VIGENCIA_POSICION_ENTREGA_MS,
  });
  return {
    evidencia,
    detenido: evidencia.posicion !== null && esCamionDetenido(posicion),
  };
}

/** Forma pública de la evidencia guardada en `asignaciones` (lecturas del API). */
export function evidenciaEntregaPublica(row: {
  deliveryPositionStatus: string | null;
  deliveryDistanceM: number | null;
  deliveryReceiverName: string | null;
  /** Ubicación de la foto de la entrega (`.specs/foto-entrega`); no sale, solo si existe. */
  deliveryEvidenceUrl?: string | null;
}): {
  estado: string;
  distancia_m: number | null;
  con_evidencia_posicion: boolean;
  receptor_nombre: string | null;
  tiene_foto: boolean;
} | null {
  if (!row.deliveryPositionStatus) {
    return null;
  }
  return {
    estado: row.deliveryPositionStatus,
    distancia_m: row.deliveryDistanceM,
    con_evidencia_posicion: row.deliveryPositionStatus === 'en_destino',
    receptor_nombre: row.deliveryReceiverName,
    tiene_foto: Boolean(row.deliveryEvidenceUrl),
  };
}
