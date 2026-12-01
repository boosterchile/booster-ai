import type { Logger } from '@booster-ai/logger';
import { eligeElGenerador } from '@booster-ai/matching-algorithm';
import {
  aceptaPostulacion,
  esAceptableOferta,
  esEstadoViaje,
} from '@booster-ai/trip-state-machine';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { empresas, offers, trips, zones } from '../db/schema.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { empresasQueDesistieron } from './desistimiento-transportista.js';
import type { NotifyTrackingLinkEmailDeps } from './notify-tracking-link-email.js';
import type { NotifyTrackingLinkDeps } from './notify-tracking-link.js';
import {
  type AcceptOfferResult,
  TripNotAcceptableError,
  acceptOffer,
  exigirPrecioDeOferta,
} from './offer-actions.js';
import { precioOfertaTransportista } from './precio-oferta.js';

/** El viaje no admite reclamo (estado, ya asignado, etc.). */
export class ViajeNoReclamableError extends Error {
  constructor(
    public readonly tripId: string,
    public readonly reason: string,
  ) {
    super(`Viaje ${tripId} no reclamable: ${reason}`);
    this.name = 'ViajeNoReclamableError';
  }
}

/** La empresa no tiene zona de recogida en la región de origen. */
export class ZonaNoCubreError extends Error {
  constructor(
    public readonly tripId: string,
    public readonly empresaId: string,
  ) {
    super(`Empresa ${empresaId} sin zona de recogida para el viaje ${tripId}`);
    this.name = 'ZonaNoCubreError';
  }
}

export class EmpresaNoTransportistaError extends Error {
  constructor(public readonly empresaId: string) {
    super(`Empresa ${empresaId} no es transportista activa`);
    this.name = 'EmpresaNoTransportistaError';
  }
}

/**
 * Security: el reclamo no puede fijar agreedPriceClp en 0 ni tomar el precio
 * de ofertas ajenas. Fuente canónica: `viajes.precio_propuesto_clp` (> 0).
 */
export class PrecioReclamoInvalidoError extends Error {
  constructor(
    public readonly tripId: string,
    public readonly proposedPriceClp: number | null,
  ) {
    super(`Viaje ${tripId} sin precio canónico válido para reclamo`);
    this.name = 'PrecioReclamoInvalidoError';
  }
}

export interface ReclamarViajeOptions {
  db: Db;
  logger: Logger;
  tripId: string;
  empresaId: string;
  userId: string;
  /** ADR-095 §3 — lo que quiere recibir, en una carga «Pido ofertas». */
  precioNetoClp?: number | undefined;
  notifyTrackingLink?: NotifyTrackingLinkDeps;
  notifyTrackingLinkEmail?: NotifyTrackingLinkEmailDeps;
}

export type ReclamarViajeResult = AcceptOfferResult & { origen: 'reclamo' };

/**
 * BARH-23: reclama un viaje en `ofertas_enviadas` sin oferta propia.
 * Crea oferta sintética si hace falta y reutiliza `acceptOffer`.
 * No relaja elegibilidad de flota al despachar.
 */
export async function reclamarViaje(opts: ReclamarViajeOptions): Promise<ReclamarViajeResult> {
  return await withBusinessSpan(
    {
      name: 'viaje.reclamar',
      attributes: {
        'booster.trip_id': opts.tripId,
        'booster.empresa_id': opts.empresaId,
        'booster.user_id': opts.userId,
      },
    },
    async (span) => {
      const result = await reclamarViajeInner(opts);
      setResultAttributes(span, {
        'booster.assignment_id': result.postulada ? undefined : result.assignment.id,
        'booster.offer_id': result.offer.id,
        'booster.offer.postulada': result.postulada,
        'booster.offer.superseded_count': result.postulada ? 0 : result.supersededOfferIds.length,
      });
      return result;
    },
  );
}

async function reclamarViajeInner(opts: ReclamarViajeOptions): Promise<ReclamarViajeResult> {
  const { db, logger, tripId, empresaId, userId } = opts;

  const empresaRows = await db
    .select({
      id: empresas.id,
      isTransportista: empresas.isTransportista,
      status: empresas.status,
      spotSuspendidaHasta: empresas.spotSuspendidaHasta,
    })
    .from(empresas)
    .where(eq(empresas.id, empresaId))
    .limit(1);
  const empresa = empresaRows[0];
  if (!empresa || !empresa.isTransportista || empresa.status !== 'activa') {
    throw new EmpresaNoTransportistaError(empresaId);
  }
  // ADR-095 §4: suspendida por desistimientos tardíos, no toma cargas de Booster Spot.
  if (empresa.spotSuspendidaHasta && empresa.spotSuspendidaHasta.getTime() > Date.now()) {
    throw new ViajeNoReclamableError(tripId, 'empresa_suspendida');
  }

  const tripRows = await db
    .select({
      id: trips.id,
      status: trips.status,
      originRegionCode: trips.originRegionCode,
      proposedPriceClp: trips.proposedPriceClp,
      comisionPctAplicada: trips.comisionPctAplicada,
      formaAsignacion: trips.formaAsignacion,
      plazoEleccionHasta: trips.plazoEleccionHasta,
      precioMaximoClp: trips.precioMaximoClp,
    })
    // rls-allowlist: el viaje no es de la transportista que reclama; su acceso se valida abajo por zona de recogida en la región de origen (BARH-23).
    .from(trips)
    .where(eq(trips.id, tripId))
    .limit(1);
  const trip = tripRows[0];
  if (!trip) {
    throw new ViajeNoReclamableError(tripId, 'missing');
  }
  // ADR-095 §2: en «Elijo yo» y «Pido ofertas» reclamar es postular sin
  // invitación, y se puede mientras la carga tenga ofertas enviadas o ya
  // espere la elección.
  const postula = eligeElGenerador(trip.formaAsignacion);
  const pideOfertas = trip.formaAsignacion === 'pido_ofertas';
  if (
    !esEstadoViaje(trip.status) ||
    !(postula ? aceptaPostulacion(trip.status) : esAceptableOferta(trip.status))
  ) {
    throw new ViajeNoReclamableError(tripId, trip.status);
  }
  // ADR-095 §1: una carga «Directa» es solo para el transportista invitado.
  if (trip.formaAsignacion === 'directa') {
    throw new ViajeNoReclamableError(tripId, 'carga_directa');
  }
  if (!trip.originRegionCode) {
    throw new ViajeNoReclamableError(tripId, 'sin_region_origen');
  }
  // Quien desistió de esta carga no la vuelve a tomar.
  if ((await empresasQueDesistieron(db, tripId)).includes(empresaId)) {
    throw new ViajeNoReclamableError(tripId, 'desistio_de_esta_carga');
  }
  // ADR-094, frente 3: el precio canónico del reclamo es lo que recibe el
  // transportista (precio del viaje menos la comisión congelada). Sin tasa
  // congelada, el precio publicado.
  //
  // ADR-095 §3: en «Pido ofertas» la carga no tiene precio; lo pone quien
  // postula. Se comprueba antes de crear nada, para que un precio rechazado
  // no deje una oferta suelta. La oferta nace sin precio y `acceptOffer` lo
  // guarda al postular.
  let precioCanonico: number | null = null;
  if (pideOfertas) {
    exigirPrecioDeOferta(trip, opts.precioNetoClp);
  } else {
    precioCanonico = precioOfertaTransportista({
      precioPublicadoClp: trip.proposedPriceClp,
      comisionPctAplicada: trip.comisionPctAplicada,
    });
    if (precioCanonico == null || precioCanonico <= 0) {
      throw new PrecioReclamoInvalidoError(tripId, precioCanonico);
    }
  }

  const zonaRows = await db
    .select({ empresaId: zones.empresaId })
    .from(zones)
    .where(
      and(
        eq(zones.empresaId, empresaId),
        eq(zones.regionCode, trip.originRegionCode),
        inArray(zones.zoneType, ['recogida', 'ambos']),
        eq(zones.isActive, true),
      ),
    )
    .limit(1);
  if (!zonaRows[0]) {
    throw new ZonaNoCubreError(tripId, empresaId);
  }

  const ofertaPropia = (
    await db
      .select({ id: offers.id, status: offers.status, expiresAt: offers.expiresAt })
      .from(offers)
      .where(
        and(
          eq(offers.tripId, tripId),
          eq(offers.empresaId, empresaId),
          eq(offers.status, 'pendiente'),
        ),
      )
      .limit(1)
  )[0];

  let offerId = ofertaPropia?.id;
  if (!offerId && postula) {
    // Una postulación viva por empresa y carga: no se postula dos veces.
    const [viva] = await db
      .select({ id: offers.id })
      .from(offers)
      .where(
        and(
          eq(offers.tripId, tripId),
          eq(offers.empresaId, empresaId),
          eq(offers.postulacionViva, true),
        ),
      )
      .limit(1);
    if (viva) {
      throw new ViajeNoReclamableError(tripId, 'ya_postulada');
    }
  }
  if (!offerId) {
    // Precio canónico del viaje — nunca 0 ni precio de ofertas ajenas
    // (Security Review HIGH discussion_r4588729632).
    const proposedPriceClp = precioCanonico;
    // Donde elige el generador, la postulación vale hasta que vence el plazo.
    const expiresAt =
      postula && trip.plazoEleccionHasta
        ? trip.plazoEleccionHasta
        : new Date(Date.now() + 60 * 60 * 1000);
    const [creada] = await db
      .insert(offers)
      .values({
        tripId,
        empresaId,
        suggestedVehicleId: null,
        score: 0,
        proposedPriceClp,
        expiresAt,
      })
      .returning({ id: offers.id });
    if (!creada) {
      throw new Error('Insert oferta de reclamo sin fila');
    }
    offerId = creada.id;
    logger.info(
      { tripId, empresaId, offerId, proposedPriceClp, origen: 'reclamo' },
      'oferta sintética creada para reclamo de carga',
    );
  }

  let accepted: AcceptOfferResult;
  try {
    accepted = await acceptOffer({
      db,
      logger,
      offerId,
      empresaId,
      userId,
      ...(pideOfertas ? { precioNetoClp: opts.precioNetoClp } : {}),
      ...(opts.notifyTrackingLink ? { notifyTrackingLink: opts.notifyTrackingLink } : {}),
      ...(opts.notifyTrackingLinkEmail
        ? { notifyTrackingLinkEmail: opts.notifyTrackingLinkEmail }
        : {}),
    });
  } catch (err) {
    if (err instanceof TripNotAcceptableError) {
      throw new ViajeNoReclamableError(tripId, err.tripStatus);
    }
    throw err;
  }

  logger.info(
    {
      tripId,
      empresaId,
      userId,
      offerId: accepted.offer.id,
      assignmentId: accepted.postulada ? null : accepted.assignment.id,
      postulada: accepted.postulada,
      origen: 'reclamo',
    },
    'viaje reclamado sin oferta previa de matching',
  );

  return { ...accepted, origen: 'reclamo' };
}
