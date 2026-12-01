import type { Logger } from '@booster-ai/logger';
import { anticipoHuella } from '@booster-ai/shared-schemas';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { denegarAceptarOferta } from '../auth/capacidades.js';
import { config } from '../config.js';
import type { Db } from '../db/client.js';
import { offers, trips, vehicles } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { alRechazarInvitacion } from '../services/asignacion-directa.js';
import { buscarReemplazo } from '../services/buscar-reemplazo.js';
import {
  OfferForbiddenForPreviewError,
  OfferNotFoundForPreviewError,
  generarEcoPreview,
} from '../services/eco-route-preview.js';
import { retirarPostulacion } from '../services/eleccion-transportista.js';
import type { NotifyTrackingLinkEmailDeps } from '../services/notify-tracking-link-email.js';
import {
  OfferExpiredError,
  OfferNotFoundError,
  OfferNotOwnedError,
  OfferNotPendingError,
  TripNotAcceptableError,
  acceptOffer,
  rejectOffer,
} from '../services/offer-actions.js';
import { respuestaPorPrecio, topeParaElTransportista } from './precio-de-oferta-http.js';

/**
 * Endpoints para que transportistas vean y respondan ofertas.
 *
 *   - GET    /offers/mine         → lista offers del activeMembership.empresa
 *   - POST   /offers/:id/accept   → acepta, crea assignment, reemplaza otras
 *   - POST   /offers/:id/reject   → rechaza con razón opcional
 */

const acceptBodySchema = z.object({
  override_vehicle_id: z.string().uuid().optional(),
  /** ADR-095 §3 — lo que el transportista quiere recibir, en «Pido ofertas». */
  precio_neto_clp: z.number().int().positive().optional(),
});

const rejectBodySchema = z.object({
  reason: z.string().min(1).max(500).optional(),
});

export function createOfferRoutes(opts: {
  db: Db;
  logger: Logger;
  /**
   * Phase 5 PR-L3 — Deps para el dispatcher de tracking link al
   * shipper post-accept. Si no se pasa, el accept funciona pero no
   * envía WhatsApp (fallback dev local).
   */
  notifyTrackingLink?: import('../services/notify-tracking-link.js').NotifyTrackingLinkDeps;
  /** seguimiento-por-correo — el mismo link por correo (canal independiente). */
  notifyTrackingLinkEmail?: NotifyTrackingLinkEmailDeps;
  /** Aviso de oferta: lo usa el matching cuando una carga «Directa» pasa a otra forma. */
  notify?: import('../services/notify-offer.js').NotifyOfferDeps | undefined;
}) {
  const app = new Hono();

  // GET /offers/mine?status=pendiente
  app.get('/mine', async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      opts.logger.error({ path: c.req.path }, '/offers/mine without userContext');
      return c.json({ error: 'internal_server_error' }, 500);
    }
    const active = userContext.activeMembership;
    if (!active) {
      return c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403);
    }
    if (!active.empresa.isTransportista) {
      return c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403);
    }

    const statusParam = c.req.query('status');
    const allowedStatus = [
      'pendiente',
      'aceptada',
      'rechazada',
      'expirada',
      'reemplazada',
      // ADR-095: las postulaciones del transportista y su desenlace.
      'postulada',
      'elegida',
      'retirada',
    ] as const;
    type OfferStatus = (typeof allowedStatus)[number];
    const status: OfferStatus =
      statusParam && (allowedStatus as readonly string[]).includes(statusParam)
        ? (statusParam as OfferStatus)
        : 'pendiente';

    const rows = await opts.db
      .select({
        offer: offers,
        trip: trips,
        // `.specs/frente2-cierre` D4 — el camión sugerido anticipa la huella.
        vehiculoId: vehicles.id,
        teltonikaImei: vehicles.teltonikaImei,
        teltonikaImeiEspejo: vehicles.teltonikaImeiEspejo,
      })
      .from(offers)
      .innerJoin(trips, eq(offers.tripId, trips.id))
      .leftJoin(vehicles, eq(vehicles.id, offers.suggestedVehicleId))
      .where(and(eq(offers.empresaId, active.empresa.id), eq(offers.status, status)))
      .orderBy(desc(offers.sentAt));

    return c.json({
      offers: rows.map((r) => ({
        id: r.offer.id,
        status: r.offer.status,
        score: r.offer.score / 1000,
        proposed_price_clp: r.offer.proposedPriceClp,
        suggested_vehicle_id: r.offer.suggestedVehicleId,
        sent_at: r.offer.sentAt,
        expires_at: r.offer.expiresAt,
        responded_at: r.offer.respondedAt,
        rejection_reason: r.offer.rejectionReason,
        trip_request: {
          id: r.trip.id,
          tracking_code: r.trip.trackingCode,
          status: r.trip.status,
          origin_address_raw: r.trip.originAddressRaw,
          origin_region_code: r.trip.originRegionCode,
          destination_address_raw: r.trip.destinationAddressRaw,
          destination_region_code: r.trip.destinationRegionCode,
          cargo_type: r.trip.cargoType,
          cargo_weight_kg: r.trip.cargoWeightKg,
          pickup_window_start: r.trip.pickupWindowStart,
          pickup_window_end: r.trip.pickupWindowEnd,
          // ADR-095: en «Elijo yo» y «Pido ofertas» aceptar es postular; el
          // generador elige antes de este plazo.
          forma_asignacion: r.trip.formaAsignacion,
          plazo_eleccion_hasta: r.trip.plazoEleccionHasta,
          // «Pido ofertas»: lo más que puede pedir, ya convertido a lo que
          // recibe (decisión 5). NULL = sin tope, o la carga no pide ofertas.
          maximo_a_recibir_clp: topeParaElTransportista(r.trip),
        },
        anticipo_huella: anticipoHuella({
          tieneTeltonika: r.vehiculoId ? Boolean(r.teltonikaImei || r.teltonikaImeiEspejo) : null,
        }),
      })),
    });
  });

  // POST /offers/:id/accept
  app.post('/:id/accept', zValidator('json', acceptBodySchema), async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'internal_server_error' }, 500);
    }
    const active = userContext.activeMembership;
    if (!active) {
      return c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403);
    }
    if (!active.empresa.isTransportista) {
      return c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403);
    }
    // CHEQUEOS_REEMPLAZADOS offers-api: antes el POST solo exigía isTransportista.
    const sinOferta = denegarAceptarOferta(c, userContext);
    if (sinOferta) {
      return sinOferta;
    }

    const offerId = c.req.param('id');

    try {
      const result = await acceptOffer({
        db: opts.db,
        logger: opts.logger,
        offerId,
        empresaId: active.empresa.id,
        userId: userContext.user.id,
        precioNetoClp: c.req.valid('json').precio_neto_clp,
        ...(opts.notifyTrackingLink ? { notifyTrackingLink: opts.notifyTrackingLink } : {}),
        ...(opts.notifyTrackingLinkEmail
          ? { notifyTrackingLinkEmail: opts.notifyTrackingLinkEmail }
          : {}),
      });
      if (result.postulada) {
        getBusinessCounter('asignacion_postulaciones_total').add(1, {
          accion: 'postular',
          resultado: 'postulada',
        });
        // ADR-095 §2: donde elige el generador no hay asignación hasta que elige.
        return c.json(
          {
            postulada: true,
            offer: {
              id: result.offer.id,
              status: result.offer.status,
              responded_at: result.offer.respondedAt,
            },
            assignment: null,
            superseded_offer_ids: [],
          },
          200,
        );
      }
      return c.json(
        {
          postulada: false,
          offer: {
            id: result.offer.id,
            status: result.offer.status,
            responded_at: result.offer.respondedAt,
          },
          assignment: {
            id: result.assignment.id,
            trip_request_id: result.assignment.tripId,
            status: result.assignment.status,
            agreed_price_clp: result.assignment.agreedPriceClp,
            accepted_at: result.assignment.acceptedAt,
          },
          superseded_offer_ids: result.supersededOfferIds,
        },
        201,
      );
    } catch (err) {
      const porPrecio = respuestaPorPrecio(c, err);
      if (porPrecio) {
        return porPrecio;
      }
      if (err instanceof OfferNotFoundError) {
        return c.json({ error: 'offer_not_found', code: 'offer_not_found' }, 404);
      }
      if (err instanceof OfferNotOwnedError) {
        return c.json({ error: 'offer_forbidden', code: 'offer_forbidden' }, 403);
      }
      if (err instanceof OfferNotPendingError) {
        return c.json(
          { error: 'offer_not_pending', code: 'offer_not_pending', status: err.status },
          409,
        );
      }
      if (err instanceof OfferExpiredError) {
        return c.json({ error: 'offer_expired', code: 'offer_expired' }, 409);
      }
      if (err instanceof TripNotAcceptableError) {
        // Race dos-carriers (trip ya asignado): preservar el código que
        // el cliente web ya traduce ("Otro transportista aceptó primero",
        // OfferCard) — antes llegaba por la violación del UNIQUE, ahora
        // el guard lo intercepta antes (review 2026-06-10).
        if (err.tripStatus === 'asignado') {
          return c.json({ error: 'trip_already_assigned', code: 'trip_already_assigned' }, 409);
        }
        return c.json(
          {
            error: 'trip_not_acceptable',
            code: 'trip_not_acceptable',
            trip_status: err.tripStatus,
          },
          409,
        );
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errMsg.toLowerCase().includes('unique') || errMsg.toLowerCase().includes('duplicate')) {
        opts.logger.warn({ err, offerId }, 'race condition: trip already assigned');
        return c.json({ error: 'trip_already_assigned', code: 'trip_already_assigned' }, 409);
      }
      opts.logger.error({ err, offerId }, 'unexpected error in /offers/:id/accept');
      throw err;
    }
  });

  // GET /offers/:id/eco-preview — Phase 1 PR-H3
  // Devuelve la huella de carbono estimada de la oferta (pre-accept).
  // Usa Routes API si está configurado; si no, fallback a tabla Chile.
  app.get('/:id/eco-preview', async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'internal_server_error' }, 500);
    }
    const active = userContext.activeMembership;
    if (!active) {
      return c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403);
    }
    if (!active.empresa.isTransportista) {
      return c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403);
    }

    const offerId = c.req.param('id');

    try {
      const preview = await generarEcoPreview({
        db: opts.db,
        logger: opts.logger,
        offerId,
        empresaId: active.empresa.id,
        routesProjectId: config.GOOGLE_CLOUD_PROJECT,
      });
      return c.json({
        trip_request_id: preview.tripId,
        suggested_vehicle_id: preview.suggestedVehicleId,
        distance_km: preview.distanceKm,
        duration_s: preview.durationS,
        fuel_liters_estimated: preview.fuelLitersEstimated,
        emisiones_kgco2e_wtw: preview.emisionesKgco2eWtw,
        emisiones_kgco2e_ttw: preview.emisionesKgco2eTtw,
        emisiones_kgco2e_wtt: preview.emisionesKgco2eWtt,
        intensidad_gco2e_por_tonkm: preview.intensidadGco2ePorTonKm,
        precision_method: preview.precisionMethod,
        data_source: preview.dataSource,
        // Phase 1 PR-H4 — polyline de Routes API para que el cliente
        // pueda mostrar visualmente la ruta sugerida sobre la que se
        // calculó el preview. null cuando data_source='tabla_chile'.
        polyline_encoded: preview.polylineEncoded,
        glec_version: preview.glecVersion,
        generated_at: preview.generatedAt,
      });
    } catch (err) {
      if (err instanceof OfferNotFoundForPreviewError) {
        return c.json({ error: 'offer_not_found', code: 'offer_not_found' }, 404);
      }
      if (err instanceof OfferForbiddenForPreviewError) {
        return c.json({ error: 'offer_forbidden', code: 'offer_forbidden' }, 403);
      }
      opts.logger.error({ err, offerId }, 'unexpected error in /offers/:id/eco-preview');
      throw err;
    }
  });

  // POST /offers/:id/retirar — ADR-095 §2: el transportista retira su
  // postulación mientras el generador no la haya elegido.
  app.post('/:id/retirar', async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'internal_server_error' }, 500);
    }
    const active = userContext.activeMembership;
    if (!active) {
      return c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403);
    }
    if (!active.empresa.isTransportista) {
      return c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403);
    }
    const sinOferta = denegarAceptarOferta(c, userContext);
    if (sinOferta) {
      return sinOferta;
    }
    const r = await retirarPostulacion({
      db: opts.db,
      logger: opts.logger,
      offerId: c.req.param('id'),
      empresaId: active.empresa.id,
      userId: userContext.user.id,
    });
    getBusinessCounter('asignacion_postulaciones_total').add(1, {
      accion: 'retirar',
      resultado: r.ok ? 'retirada' : r.code,
    });
    if (r.ok) {
      return c.json({ offer: { id: c.req.param('id'), status: 'retirada' } });
    }
    if (r.code === 'offer_not_found') {
      return c.json({ error: r.code, code: r.code }, 404);
    }
    if (r.code === 'no_postulada') {
      return c.json({ error: r.code, code: r.code, status: r.status }, 409);
    }
    return c.json({ error: r.code, code: r.code }, 403);
  });

  // POST /offers/:id/reject
  app.post('/:id/reject', zValidator('json', rejectBodySchema), async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'internal_server_error' }, 500);
    }
    const active = userContext.activeMembership;
    if (!active) {
      return c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403);
    }
    if (!active.empresa.isTransportista) {
      return c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403);
    }
    // CHEQUEOS_REEMPLAZADOS offers-api: antes el POST solo exigía isTransportista.
    const sinOferta = denegarAceptarOferta(c, userContext);
    if (sinOferta) {
      return sinOferta;
    }

    const offerId = c.req.param('id');
    const body = c.req.valid('json');

    try {
      const offer = await rejectOffer({
        db: opts.db,
        logger: opts.logger,
        offerId,
        empresaId: active.empresa.id,
        userId: userContext.user.id,
        reason: body.reason,
      });
      // ADR-095 §1: si era la invitación de una carga «Directa», la carga
      // pasa de inmediato a la forma siguiente y sale a buscar transportista.
      if (
        await alRechazarInvitacion(
          { db: opts.db, logger: opts.logger },
          { tripId: offer.tripId, empresaId: active.empresa.id },
        )
      ) {
        await buscarReemplazo({
          db: opts.db,
          logger: opts.logger,
          tripId: offer.tripId,
          notify: opts.notify,
        });
      }
      return c.json({
        offer: {
          id: offer.id,
          status: offer.status,
          responded_at: offer.respondedAt,
          rejection_reason: offer.rejectionReason,
        },
      });
    } catch (err) {
      if (err instanceof OfferNotFoundError) {
        return c.json({ error: 'offer_not_found', code: 'offer_not_found' }, 404);
      }
      if (err instanceof OfferNotOwnedError) {
        return c.json({ error: 'offer_forbidden', code: 'offer_forbidden' }, 403);
      }
      if (err instanceof OfferNotPendingError) {
        return c.json(
          { error: 'offer_not_pending', code: 'offer_not_pending', status: err.status },
          409,
        );
      }
      opts.logger.error({ err, offerId }, 'unexpected error in /offers/:id/reject');
      throw err;
    }
  });

  return app;
}
