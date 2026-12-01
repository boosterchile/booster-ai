/**
 * Lookup público del estado de un trip por `tracking_token_publico`
 * (Phase 5 PR-L1 + L2).
 *
 * Sin auth — el endpoint que llama esto NO requiere login. La defensa
 * es la opacidad del token (UUID v4, 122 bits de entropía no
 * enumerable) + la **mínima exposición de datos**: solo lo necesario
 * para que el shipper o consignee sepa "dónde está mi carga", nunca
 * datos del transportista (RUT, plate completa) ni precios.
 *
 * **Datos expuestos por design**:
 *   - Trip: tracking_code, status, zona de origen / destino («Comuna, Región»;
 *     nunca la dirección: `.specs/seguimiento-publico-minimizacion/` §3.4),
 *     tipo de carga
 *   - Vehículo: tipo + plate parcial (últimos 4 chars) + posición
 *     reciente (lat/lng + speed) si <30 min vieja, de Teltonika o —si no hay
 *     Teltonika fresco— del móvil del conductor (`posicion-en-vivo.ts`)
 *   - Progress (PR-L2): avg_speed_kmh_last_15min + last_position_age_seconds
 *     para que el consignee pueda interpretar el progreso ("se está
 *     moviendo", "lleva 5 min sin reportar")
 *   - ETA: aún null — la fórmula real necesita coords de destino que el
 *     trips schema NO tiene (solo address text). Difiere a PR-L2b: o
 *     geocodificar y guardar lat/lng al crear el trip, o llamar Routes
 *     API on-demand con caché 60s.
 *
 * **Datos NO expuestos**:
 *   - Plate completa, RUT del transportista, precio acordado
 *   - Driver name (privacy del conductor; el chat se hará con role abstracto)
 *   - Telemetría histórica más vieja que 30min
 */

import type { Presentacion } from '@booster-ai/certificate-generator';
import type { Logger } from '@booster-ai/logger';
import { regionLabel } from '@booster-ai/notification-fan-out';
import { comunaPorCodigo } from '@booster-ai/shared-schemas';
import { eq } from 'drizzle-orm';
import { viajeDeLaAsignacion } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { vehiculoDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { assignments, tripMetrics, trips, vehicles } from '../db/schema.js';
import { haversineKm } from './calcular-cobertura-telemetria.js';
import { computeRouteEta } from './compute-route-eta.js';
import { type LivePositionSource, resolverPosicionEnVivo } from './posicion-en-vivo.js';
import { presentacionDesdeMetricas } from './presentacion-huella.js';
import { contextoDeRuta, minutosPorParadasIntermedias } from './ruta-en-seguimiento.js';

/**
 * Centroides aproximados (capital regional) para las 16 regiones de
 * Chile. Lat/lng en decimal grados. Usados solo para estimar ETA en
 * tracking público — no son precisos al destino exacto, pero dan una
 * señal direccional aceptable para la UX "cuánto falta".
 *
 * Source: Wikipedia / OpenStreetMap (capital de cada región).
 *
 * Trade-off explícito: ETA basado en haversine a centroide regional
 * tiene error ±20-30% vs Routes API real. Ventaja: cero costo
 * runtime, cero schema change, ETA disponible para el 100% de los
 * trips. Cuando el negocio justifique precisión, agregamos Routes
 * API on-demand con cache (PR-L2c).
 */
export const REGION_CENTROIDS_LAT_LNG: Record<string, { lat: number; lng: number }> = {
  XV: { lat: -18.4783, lng: -70.3126 }, // Arica
  I: { lat: -20.2208, lng: -70.1431 }, // Iquique
  II: { lat: -23.6509, lng: -70.3975 }, // Antofagasta
  III: { lat: -27.3668, lng: -70.3322 }, // Copiapó
  IV: { lat: -29.9027, lng: -71.2519 }, // La Serena
  V: { lat: -33.0472, lng: -71.6127 }, // Valparaíso
  XIII: { lat: -33.4489, lng: -70.6693 }, // Santiago (RM)
  VI: { lat: -34.1708, lng: -70.7444 }, // Rancagua
  VII: { lat: -35.4264, lng: -71.6553 }, // Talca
  XVI: { lat: -36.6063, lng: -72.1034 }, // Chillán
  VIII: { lat: -36.8201, lng: -73.0444 }, // Concepción
  IX: { lat: -38.7359, lng: -72.5904 }, // Temuco
  XIV: { lat: -39.8142, lng: -73.2459 }, // Valdivia
  X: { lat: -41.4717, lng: -72.9367 }, // Puerto Montt
  XI: { lat: -45.5712, lng: -72.0686 }, // Coyhaique
  XII: { lat: -53.1638, lng: -70.9171 }, // Punta Arenas
};

/**
 * Factor de ajuste haversine → distancia por carretera.
 * Empíricamente: la red vial chilena suele agregar ~30% sobre la
 * distancia great-circle (montaña + desviaciones). Aplicado al
 * haversine para obtener una estimación de km reales.
 */
const ROAD_DISTANCE_FACTOR = 1.3;

export interface PublicTrackingPosition {
  /** ISO 8601 cuando el GPS lo emitió. */
  timestamp: string;
  /** Latitud decimal. */
  latitude: number;
  /** Longitud decimal. */
  longitude: number;
  /** Velocidad estimada en km/h. */
  speed_kmh: number | null;
}

/**
 * Señales de progreso del viaje calculadas a partir del historial
 * reciente de telemetría (Phase 5 PR-L2). El frontend las usa para
 * interpretar el contexto: "se está moviendo a buen ritmo" vs "está
 * detenido hace mucho" vs "perdió señal hace 5 min".
 */
export interface PublicTrackingProgress {
  /**
   * Velocidad promedio en los últimos 15 min (km/h). Null si hay <2
   * lecturas en la ventana o si todas reportan 0 (vehículo parado).
   *
   * Útil para detectar "lleva 30 min sin moverse" vs "va a 70 km/h
   * sostenido". Más estable que `position.speed_kmh` que es la lectura
   * instantánea (puede ser 0 en un semáforo aunque el viaje esté en
   * ritmo normal).
   */
  avg_speed_kmh_last_15min: number | null;
  /**
   * Edad de la última posición en segundos. 0 = recién llegó, 600 = 10 min.
   * El frontend muestra "actualizado hace X min" para que el consignee
   * tenga confianza calibrada en la posición. Null si no hay posición
   * (ningún ping <30min).
   */
  last_position_age_seconds: number | null;
}

export interface PublicTrackingResponse {
  status: 'found';
  trip: {
    tracking_code: string;
    status: string;
    origin_address: string;
    destination_address: string;
    cargo_type: string;
  };
  vehicle: {
    /**
     * Tipo del vehículo (e.g. 'camion_3_4'). Sin vehículo declarado aún
     * (matching-desde-la-carga §3.7 / §3.11): `'por_asignar'`.
     */
    type: string;
    /** Últimos 4 chars de la plate, formato `**** XX12`. Privacy. Null si por asignar. */
    plate_partial: string | null;
  };
  /** Posición reciente del vehículo. null si no hay lectura <30min. */
  position: PublicTrackingPosition | null;
  /**
   * De dónde sale `position` (y `progress`/`eta_minutes`, que se calculan sobre
   * la misma fuente): `teltonika` = GPS del vehículo; `mobile` = teléfono del
   * conductor. null si no hay posición. Live ≠ certificación (ADR-077).
   */
  position_source: LivePositionSource | null;
  /** Señales de progreso (PR-L2). */
  progress: PublicTrackingProgress;
  /**
   * ETA en minutos al centroide de la región destino (PR-L2b).
   * Computado de haversine(currentPos → regionCentroid) × 1.3 / avgSpeed.
   * Null si:
   *   - Sin posición reciente
   *   - avgSpeed null o 0 (vehículo parado)
   *   - Region destino sin centroide mapeado (códigos legacy)
   *   - Trip status ya entregado / cancelado (no aplica ETA)
   */
  eta_minutes: number | null;
  /**
   * viaje-por-fases §3.5 — solo con el viaje entregado. `con_evidencia_posicion`
   * es null en entregas anteriores a la regla. No sale quién recibió, la
   * distancia ni coordenadas (minimización).
   */
  entrega: { entregado_en: string | null; con_evidencia_posicion: boolean | null } | null;
  /**
   * Huella del viaje entregado, con la presentación de su sello (ADR-091).
   * Null mientras el viaje no esté entregado o si aún no hay cifra.
   */
  huella: { kg_co2e: number; presentacion: Presentacion } | null;
}

export type PublicTrackingResult = PublicTrackingResponse | { status: 'not_found' };

/** Ventana para calcular avg_speed_kmh_last_15min. */
const AVG_SPEED_WINDOW_MINUTES = 15;

const DAY_MS = 86_400_000;
/**
 * TTL tras estado terminal (días): el destinatario puede consultar el
 * comprobante/estado N días post-entrega/cancelación antes de que el link
 * muera. Una semana cubre verificación/disputa; no indefinido.
 */
export const TOKEN_TTL_AFTER_TERMINAL_DAYS = 7;
/**
 * Cap absoluto (días) desde `aceptado_en`. Garantiza **no-permanencia** aun
 * para viajes que nunca alcanzan estado terminal (stuck/abandonados). Un viaje
 * abierto >30 días es anómalo en flete doméstico Chile (<2 días típico).
 */
export const TOKEN_TTL_ABSOLUTE_DAYS = 30;

/**
 * Instante (epoch ms) tras el cual el token deja de ser válido. Función pura.
 *
 * - `overrideMs` (columna `tracking_token_expira_en`) **gana** si está seteado —
 *   habilita revocación manual (setearlo a un instante pasado → expira ya).
 * - si no: `min(terminal + AFTER_TERMINAL, aceptado + ABSOLUTE)` con
 *   `terminal = entregado ?? cancelado`. Sin terminal (viaje activo):
 *   `aceptado + ABSOLUTE`. Nunca permanente.
 */
export function computeTokenExpiry(opts: {
  acceptedAtMs: number;
  deliveredAtMs: number | null;
  cancelledAtMs: number | null;
  overrideMs: number | null;
}): number {
  if (opts.overrideMs !== null) {
    return opts.overrideMs;
  }
  const absolute = opts.acceptedAtMs + TOKEN_TTL_ABSOLUTE_DAYS * DAY_MS;
  const terminalMs = opts.deliveredAtMs ?? opts.cancelledAtMs;
  if (terminalMs !== null) {
    return Math.min(terminalMs + TOKEN_TTL_AFTER_TERMINAL_DAYS * DAY_MS, absolute);
  }
  return absolute;
}

/**
 * Zona de un extremo del viaje para el público: «Comuna, Región», solo la
 * región si la carga no tiene comuna (o el código no existe), «—» sin ambas.
 */
function zona(comunaCode: string | null, regionCode: string | null): string {
  const comuna = comunaCode ? comunaPorCodigo(comunaCode)?.name : undefined;
  if (!regionCode) {
    return comuna ?? '—';
  }
  const region = regionLabel(regionCode);
  return comuna ? `${comuna}, ${region}` : region;
}

/**
 * La asignación de un token público vigente, o null. Mismas reglas que el
 * seguimiento: formato, existencia y vencimiento, sin decir cuál falló. La
 * usan las acciones de quien recibe (`.specs/mensajes-cortos-conductor`).
 */
export async function resolverAsignacionPorToken(opts: {
  db: Db;
  token: string;
  nowMs?: number;
}): Promise<{ assignmentId: string } | null> {
  if (!isUuidLike(opts.token)) {
    return null;
  }
  // rls-allowlist: acceso público por token, sin tenant de sesión por diseño (igual que getPublicTracking).
  const [row] = await opts.db
    .select({
      assignmentId: assignments.id,
      acceptedAt: assignments.acceptedAt,
      deliveredAt: assignments.deliveredAt,
      cancelledAt: assignments.cancelledAt,
      tokenExpiresAt: assignments.trackingTokenExpiresAt,
    })
    .from(assignments)
    .where(eq(assignments.publicTrackingToken, opts.token))
    .limit(1);
  if (!row) {
    return null;
  }
  const vence = computeTokenExpiry({
    acceptedAtMs: row.acceptedAt.getTime(),
    deliveredAtMs: row.deliveredAt ? row.deliveredAt.getTime() : null,
    cancelledAtMs: row.cancelledAt ? row.cancelledAt.getTime() : null,
    overrideMs: row.tokenExpiresAt ? row.tokenExpiresAt.getTime() : null,
  });
  return (opts.nowMs ?? Date.now()) > vence ? null : { assignmentId: row.assignmentId };
}

export async function getPublicTracking(opts: {
  db: Db;
  logger: Logger;
  token: string;
  /**
   * GCP project ID para X-Goog-User-Project en Routes API (ADR-038).
   * Si presente, ETA se calcula con distancia real por carretera al
   * destino exacto. Fallback al ETA de centroide regional (PR-L2b) si
   * ausente o el call falla.
   */
  routesProjectId?: string | undefined;
}): Promise<PublicTrackingResult> {
  const { db, logger, token, routesProjectId } = opts;

  // Validar formato UUID antes de query — si no parece UUID, no
  // pegamos la DB (defensa contra scanning).
  if (!isUuidLike(token)) {
    return { status: 'not_found' };
  }

  // Lookup por token. Index UNIQUE garantiza O(log n).
  // LEFT JOIN al vehículo: aceptar sin vehículo (§3.7) no debe devolver
  // not_found con un token válido.
  const rows = await db
    .select({
      assignmentId: assignments.id,
      tripId: trips.id,
      tripStatus: trips.status,
      trackingCode: trips.trackingCode,
      originRegionCode: trips.originRegionCode,
      originComunaCode: trips.originComunaCode,
      // La dirección de destino solo alimenta la hora estimada; no sale en la respuesta.
      destAddr: trips.destinationAddressRaw,
      destRegionCode: trips.destinationRegionCode,
      destComunaCode: trips.destinationComunaCode,
      cargoType: trips.cargoType,
      vehicleId: vehicles.id,
      vehicleType: vehicles.vehicleType,
      vehiclePlate: vehicles.plate,
      acceptedAt: assignments.acceptedAt,
      deliveredAt: assignments.deliveredAt,
      cancelledAt: assignments.cancelledAt,
      tokenExpiresAt: assignments.trackingTokenExpiresAt,
      rutaId: assignments.rutaId,
      destLat: trips.destinationLatitude,
      destLng: trips.destinationLongitude,
      deliveryPositionStatus: assignments.deliveryPositionStatus,
      emisionesReales: tripMetrics.carbonEmissionsKgco2eActual,
      emisionesEstimadas: tripMetrics.carbonEmissionsKgco2eEstimated,
      certificationLevel: tripMetrics.certificationLevel,
      routeDataSource: tripMetrics.routeDataSource,
      coveragePct: tripMetrics.coveragePct,
    })
    // rls-allowlist: tracking público por token, sin tenant de sesión por diseño (censo §2 / rls-viabilidad §3)
    .from(assignments)
    .innerJoin(trips, viajeDeLaAsignacion())
    .leftJoin(vehicles, eq(vehicles.id, vehiculoDeAsignacion))
    .leftJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
    .where(eq(assignments.publicTrackingToken, token))
    .limit(1);

  const row = rows[0];
  if (!row) {
    logger.info({ token: token.slice(0, 8) }, 'public tracking: token not found');
    return { status: 'not_found' };
  }

  const now = Date.now();

  // TTL / revocación (fix privacidad): token expirado → 404 neutro, idéntico a
  // token inválido/inexistente (no filtra que el token existió).
  const expiryMs = computeTokenExpiry({
    acceptedAtMs: row.acceptedAt.getTime(),
    deliveredAtMs: row.deliveredAt ? row.deliveredAt.getTime() : null,
    cancelledAtMs: row.cancelledAt ? row.cancelledAt.getTime() : null,
    overrideMs: row.tokenExpiresAt ? row.tokenExpiresAt.getTime() : null,
  });
  if (now > expiryMs) {
    logger.info({ token: token.slice(0, 8) }, 'public tracking: token expired');
    return { status: 'not_found' };
  }

  // Datos vivos (position/progress/eta): una sola lectura, compartida con el
  // detalle del generador. El corte por estado (fix privacidad) vive adentro.
  // Sin vehículo no hay telemetría ni GPS móvil que consultar.
  const live: LiveTracking = row.vehicleId
    ? await computeLiveTracking({
        db,
        logger,
        assignmentId: row.assignmentId,
        vehicleId: row.vehicleId,
        tripId: row.tripId,
        tripStatus: row.tripStatus,
        destinationAddress: row.destAddr,
        destRegionCode: row.destRegionCode,
        routesProjectId,
        nowMs: now,
        rutaId: row.rutaId,
        destino: coordenadaDe(row.destLat, row.destLng),
      })
    : {
        position: null,
        positionSource: null,
        angleDeg: null,
        progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
        etaMinutes: null,
      };

  const entregado = row.tripStatus === 'entregado';
  const kgCrudo = row.emisionesReales ?? row.emisionesEstimadas;
  const kgNumero = kgCrudo == null ? Number.NaN : Number(kgCrudo);
  const kgHuella = Number.isFinite(kgNumero) ? kgNumero : null;

  return {
    status: 'found',
    trip: {
      tracking_code: row.trackingCode,
      status: row.tripStatus,
      origin_address: zona(row.originComunaCode, row.originRegionCode),
      destination_address: zona(row.destComunaCode, row.destRegionCode),
      cargo_type: row.cargoType,
    },
    vehicle:
      row.vehicleId && row.vehicleType && row.vehiclePlate
        ? {
            type: row.vehicleType,
            plate_partial: maskPlate(row.vehiclePlate),
          }
        : {
            type: 'por_asignar',
            plate_partial: null,
          },
    position: live.position,
    position_source: live.positionSource,
    progress: live.progress,
    eta_minutes: live.etaMinutes,
    entrega: entregado
      ? {
          entregado_en: row.deliveredAt ? row.deliveredAt.toISOString() : null,
          con_evidencia_posicion: row.deliveryPositionStatus
            ? row.deliveryPositionStatus === 'en_destino'
            : null,
        }
      : null,
    huella:
      entregado && kgHuella !== null
        ? {
            kg_co2e: kgHuella,
            presentacion: presentacionDesdeMetricas({
              certificationLevel: row.certificationLevel,
              routeDataSource: row.routeDataSource,
              coveragePct: row.coveragePct,
            }),
          }
        : null,
  };
}

export interface LiveTracking {
  position: PublicTrackingPosition | null;
  positionSource: LivePositionSource | null;
  /** Rumbo de la última posición. No va al público; lo usa el mapa del generador. */
  angleDeg: number | null;
  progress: PublicTrackingProgress;
  etaMinutes: number | null;
}

/**
 * Lectura ÚNICA de los datos vivos de un viaje: última posición (Teltonika
 * fresco o, si no, móvil del conductor — `resolverPosicionEnVivo`), progreso y
 * ETA, todos sobre la misma fuente. La comparten el tracking público y el
 * detalle del generador (`GET /trip-requests-v2/:id`).
 *
 * Corte de posición (fix privacidad): fuera de `asignado | en_proceso` todo es
 * null y no se consulta nada — el vehículo puede estar ya en otra carga. Se
 * siguen viendo ruta+direcciones+estado+vehículo, que arma el caller.
 */
export async function computeLiveTracking(opts: {
  db: Db;
  logger: Logger;
  assignmentId: string;
  vehicleId: string;
  tripId: string;
  tripStatus: string;
  destinationAddress: string;
  destRegionCode: string | null;
  routesProjectId?: string | undefined;
  nowMs: number;
  /** Ruta de la asignación; sin ella el servicio se sigue como si viajara solo. */
  rutaId?: string | null | undefined;
  /** Coordenadas del destino, para estimar el desvío de las paradas intermedias. */
  destino?: { lat: number; lng: number } | null | undefined;
}): Promise<LiveTracking> {
  const { db, logger, tripId, tripStatus, nowMs } = opts;

  // Ruta compartida (spec ruta-parada-servicio §4.7): la posición del camión
  // solo se entrega entre la recogida y la entrega de ESTE servicio. Antes,
  // el camión anda con cargas de otros.
  const ruta = opts.rutaId ? await contextoDeRuta(db, { rutaId: opts.rutaId, tripId }) : null;
  if (ruta?.compartida && tripStatus !== 'en_proceso') {
    return {
      position: null,
      positionSource: null,
      angleDeg: null,
      progress: { avg_speed_kmh_last_15min: null, last_position_age_seconds: null },
      etaMinutes: null,
    };
  }

  const live = await resolverPosicionEnVivo({
    db,
    assignmentId: opts.assignmentId,
    vehicleId: opts.vehicleId,
    tripStatus,
    nowMs,
    asignacionesDeLaRuta: ruta?.compartida ? ruta.asignacionIds : undefined,
  });

  // La última posición es el primer elemento (DESC). avg_speed usa la
  // sub-ventana de 15min (computeProgress) sobre los pings de la MISMA fuente.
  const latest = live.pings[0];
  const position: PublicTrackingPosition | null = latest
    ? {
        timestamp: latest.timestamp.toISOString(),
        latitude: latest.latitude,
        longitude: latest.longitude,
        speed_kmh: latest.speedKmh,
      }
    : null;

  const progress = computeProgress({
    pings: live.pings.map((p) => ({ timestamp: p.timestamp, speedKmh: p.speedKmh })),
    nowMs,
  });

  // Phase 5 PR-L2b — ETA al centroide regional (fallback de PR-L2c).
  const fallbackEtaMinutes = computeEtaMinutes({
    currentLat: position?.latitude ?? null,
    currentLng: position?.longitude ?? null,
    destRegionCode: opts.destRegionCode,
    avgSpeedKmh: progress.avg_speed_kmh_last_15min,
    tripStatus,
  });

  // Phase 5 PR-L2c — upgrade a Routes API on-demand (distancia real por
  // carretera al destino), con fallback automático al centroide. Sin posición
  // no hay nada que mejorar.
  let etaMinutes = fallbackEtaMinutes;
  if (position && !NO_ETA_STATUSES.has(tripStatus)) {
    const routeEtaResult = await computeRouteEta({
      logger,
      tripId,
      currentLat: position.latitude,
      currentLng: position.longitude,
      destinationAddress: opts.destinationAddress,
      avgSpeedKmh: progress.avg_speed_kmh_last_15min,
      fallbackEtaMinutes,
      routesProjectId: opts.routesProjectId,
    });
    etaMinutes = routeEtaResult.etaMinutes;
    logger.debug(
      { tripId, etaMinutes, source: routeEtaResult.source, positionSource: live.source },
      'live tracking eta computed',
    );
  }

  // La hora estimada suma las paradas intermedias que quedan antes de la
  // entrega de este servicio (§4.7). No dice cuántas son ni dónde quedan.
  if (etaMinutes !== null && ruta && ruta.paradasIntermedias.length > 0) {
    etaMinutes += minutosPorParadasIntermedias({
      posicion: position ? { lat: position.latitude, lng: position.longitude } : null,
      destino: opts.destino ?? null,
      paradas: ruta.paradasIntermedias,
      avgSpeedKmh: progress.avg_speed_kmh_last_15min,
    });
  }

  return {
    position,
    positionSource: live.source,
    angleDeg: latest?.angleDeg ?? null,
    progress,
    etaMinutes,
  };
}

/** Coordenadas guardadas como `numeric` (texto) → números, o null si faltan. */
export function coordenadaDe(
  lat: string | null | undefined,
  lng: string | null | undefined,
): { lat: number; lng: number } | null {
  if (lat == null || lng == null) {
    return null;
  }
  const a = Number(lat);
  const b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) ? { lat: a, lng: b } : null;
}

/**
 * Estados del trip donde el ETA NO aplica — el viaje ya cerró o no
 * empezó, exponer "X minutos" sería confuso.
 */
const NO_ETA_STATUSES = new Set(['entregado', 'cancelado', 'expirado', 'esperando_match']);

/**
 * Calcula ETA en minutos al centroide de la región destino (Phase 5 PR-L2b).
 *
 * **Pure function** — sin I/O. Recibe ya:
 *   - currentLat/currentLng: última posición conocida (null si stale)
 *   - destRegionCode: código de región (null si trip viejo sin captura)
 *   - avgSpeedKmh: promedio de últimos 15 min (null si <2 pings o avg=0)
 *   - tripStatus: para early-return en estados terminales
 *
 * Fórmula: `ROAD_DISTANCE_FACTOR × haversine(current → centroid) / avgSpeed × 60`
 *
 * Devuelve null si NO se puede estimar (cualquier input crítico null).
 * El cliente muestra "—" o "calculando" en vez de "N/A" — el campo
 * siempre presente en el response shape, valor opcional.
 *
 * **Trade-off documentado**: ETA al centroide regional ≠ ETA al destino
 * exacto. Para Santiago→Coquimbo, el centroide es La Serena (capital
 * IV), pero el destino podría ser Vicuña, Ovalle, etc. — error
 * potencial ±50-100 km. Aceptable para señal direccional ("aún ~3
 * horas") pero NO para SLA contractual de horario de entrega. PR-L2c
 * agregará Routes API on-demand cuando justifique el costo.
 */
export function computeEtaMinutes(opts: {
  currentLat: number | null;
  currentLng: number | null;
  destRegionCode: string | null;
  avgSpeedKmh: number | null;
  tripStatus: string;
}): number | null {
  const { currentLat, currentLng, destRegionCode, avgSpeedKmh, tripStatus } = opts;

  // Trip cerrado / no empezado → no ETA.
  if (NO_ETA_STATUSES.has(tripStatus)) {
    return null;
  }
  if (currentLat === null || currentLng === null) {
    return null;
  }
  if (destRegionCode === null) {
    return null;
  }
  if (avgSpeedKmh === null || avgSpeedKmh <= 0) {
    return null;
  }

  const centroid = REGION_CENTROIDS_LAT_LNG[destRegionCode];
  if (!centroid) {
    // Código no mapeado (legacy o typo). Sin centroide, no ETA.
    return null;
  }

  const haversineDistKm = haversineKm(currentLat, currentLng, centroid.lat, centroid.lng);
  const roadDistKm = haversineDistKm * ROAD_DISTANCE_FACTOR;
  const etaHours = roadDistKm / avgSpeedKmh;
  const etaMins = etaHours * 60;

  // Si el ETA computado es <1 min, redondeamos a 1 (UX: "1 min" tiene
  // sentido; "0 min" sugiere "ya llegó" que es confuso si el vehículo
  // está aún a 500m).
  return Math.max(1, Math.round(etaMins));
}

/**
 * Calcula las señales de progreso a partir del historial reciente de
 * telemetría. **Pure function** — recibe los pings ya filtrados por la
 * caller, no toca la DB.
 *
 * Reglas:
 *   - `avg_speed_kmh_last_15min` = promedio de speedKmh sobre pings con
 *     timestamp dentro de 15min. Excluye speedKmh=null. Devuelve null si
 *     hay <2 pings en la ventana O si todos los speeds son 0 (vehículo
 *     parado — exponer "0 km/h" puede ser confuso, mejor null).
 *   - `last_position_age_seconds` = (now - latest.timestamp) en segundos.
 *     Null si no hay pings.
 *
 * El cap defensivo de pings en la query (200) garantiza que esta función
 * corre en O(N) pequeño aún en viajes largos con muchos pings.
 */
export function computeProgress(opts: {
  pings: Array<{ timestamp: Date; speedKmh: number | null }>;
  nowMs: number;
}): PublicTrackingProgress {
  const { pings, nowMs } = opts;

  if (pings.length === 0) {
    return { avg_speed_kmh_last_15min: null, last_position_age_seconds: null };
  }

  const latest = pings[0]; // pings vienen orderBy DESC
  const lastPositionAgeSeconds = latest
    ? Math.max(0, Math.floor((nowMs - latest.timestamp.getTime()) / 1000))
    : null;

  const avgSpeedCutoff = nowMs - AVG_SPEED_WINDOW_MINUTES * 60_000;
  const speedsInWindow = pings
    .filter((p) => p.timestamp.getTime() >= avgSpeedCutoff && p.speedKmh !== null)
    .map((p) => p.speedKmh as number);

  let avgSpeed: number | null = null;
  if (speedsInWindow.length >= 2) {
    const sum = speedsInWindow.reduce((acc, s) => acc + s, 0);
    const avg = sum / speedsInWindow.length;
    // Si el avg es 0 (todas las lecturas en cero), devolver null —
    // ambiguo entre "vehículo detenido legítimamente" y "GPS roto".
    // El UI prefiere mostrar nada vs un "0 km/h" que confunde.
    avgSpeed = avg > 0 ? Number(avg.toFixed(1)) : null;
  }

  return {
    avg_speed_kmh_last_15min: avgSpeed,
    last_position_age_seconds: lastPositionAgeSeconds,
  };
}

/**
 * Devuelve la plate enmascarada — solo los últimos 4 chars visibles,
 * el resto reemplazado por `*`. Privacy: el consignee no necesita
 * la plate completa, solo identificar visualmente al vehículo cuando
 * llegue ("la mía es la que termina en KZ12").
 */
export function maskPlate(plate: string): string {
  const trimmed = plate.replace(/\s+/g, '').toUpperCase();
  if (trimmed.length <= 4) {
    return trimmed;
  }
  const visible = trimmed.slice(-4);
  const masked = '*'.repeat(trimmed.length - 4);
  return `${masked}${visible}`;
}

/**
 * Validación lightweight de formato UUID (8-4-4-4-12 hex). No usamos
 * el package `uuid` por evitar la dep — el regex es suficiente para
 * descartar tokens malformados antes de query.
 */
export function isUuidLike(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
