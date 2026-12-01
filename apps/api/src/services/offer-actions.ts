import { randomUUID } from 'node:crypto';
import type { Logger } from '@booster-ai/logger';
import { eligeElGenerador } from '@booster-ai/matching-algorithm';
import {
  aceptaPostulacion,
  assertTransicion,
  esAceptableOferta,
  esEstadoViaje,
} from '@booster-ai/trip-state-machine';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { config } from '../config.js';
import type { Db } from '../db/client.js';
import {
  type AssignmentRow,
  type OfferRow,
  assignments,
  offers,
  tripEvents,
  trips,
} from '../db/schema.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { calcularMetricasEstimadas } from './calcular-metricas-viaje.js';
import { crearRutaDeAsignacion } from './crear-ruta-de-asignacion.js';
import { soltarEnlaceDeSeguimiento } from './enlace-de-seguimiento-heredado.js';
import {
  type NotifyTrackingLinkEmailDeps,
  notifyTrackingLinkEmailAtAssignment,
} from './notify-tracking-link-email.js';
import {
  type NotifyTrackingLinkDeps,
  notifyTrackingLinkAtAssignment,
} from './notify-tracking-link.js';
import { persistEcoRoutePolyline } from './persist-eco-route-polyline.js';
import { CargaSinTasaCongeladaError, evaluarOfertaDePrecio } from './precio-postulacion.js';

/**
 * Errores tipados para mapear a HTTP status en el route layer.
 */
export class OfferNotFoundError extends Error {
  constructor(public readonly offerId: string) {
    super(`Offer ${offerId} not found`);
    this.name = 'OfferNotFoundError';
  }
}

export class OfferNotOwnedError extends Error {
  constructor(
    public readonly offerId: string,
    public readonly empresaId: string,
  ) {
    super(`Offer ${offerId} does not belong to empresa ${empresaId}`);
    this.name = 'OfferNotOwnedError';
  }
}

export class OfferNotPendingError extends Error {
  constructor(
    public readonly offerId: string,
    public readonly status: string,
  ) {
    super(`Offer ${offerId} is in status ${status}, not pendiente`);
    this.name = 'OfferNotPendingError';
  }
}

export class OfferExpiredError extends Error {
  constructor(public readonly offerId: string) {
    super(`Offer ${offerId} has expired`);
    this.name = 'OfferExpiredError';
  }
}

/**
 * El trip de la oferta no está en un estado aceptable. Cubre el race
 * accept-post-cancel (auditoría 2026-06-09): sin este guard, aceptar una
 * oferta pendiente de un trip cancelado lo "resucitaba" a asignado.
 * `tripStatus === 'missing'` si la fila del trip no existe.
 */
export class TripNotAcceptableError extends Error {
  constructor(
    public readonly tripId: string,
    public readonly tripStatus: string,
  ) {
    super(`Trip ${tripId} is in status ${tripStatus}, offers are not acceptable`);
    this.name = 'TripNotAcceptableError';
  }
}

/**
 * ADR-095 §3, «Pido ofertas»: lo que el transportista pidió recibir no sirve
 * para postular. `maximoNetoClp` es el tope que él ve, cuando lo hay.
 */
export class PrecioDeOfertaError extends Error {
  constructor(
    public readonly code: 'falta_precio' | 'precio_invalido' | 'oferta_sobre_el_maximo',
    public readonly maximoNetoClp: number | null = null,
  ) {
    super(`Precio de la oferta no válido: ${code}`);
    this.name = 'PrecioDeOfertaError';
  }
}

/**
 * Comprueba lo que pide el transportista contra la tasa y el tope de la carga.
 * Devuelve el neto aceptado.
 *
 * @throws PrecioDeOfertaError
 */
export function exigirPrecioDeOferta(
  carga: Parameters<typeof evaluarOfertaDePrecio>[0],
  precioNetoClp: number | undefined,
): number {
  if (precioNetoClp === undefined) {
    throw new PrecioDeOfertaError('falta_precio');
  }
  if (carga.comisionPctAplicada == null) {
    // Sin tasa congelada no hay precio del viaje que calcular: la carga se
    // publicó sin los precios nuevos y no puede pedir ofertas.
    throw new CargaSinTasaCongeladaError();
  }
  const precio = evaluarOfertaDePrecio(carga, precioNetoClp);
  if (!precio.ok) {
    throw precio.motivo === 'sobre_el_maximo'
      ? new PrecioDeOfertaError('oferta_sobre_el_maximo', precio.maximoNetoClp)
      : new PrecioDeOfertaError('precio_invalido');
  }
  return precio.netoClp;
}

/** La oferta se aceptó y el viaje quedó asignado (forma automática o directa). */
export interface AsignacionResult {
  postulada: false;
  offer: OfferRow;
  assignment: AssignmentRow;
  supersededOfferIds: string[];
}

/**
 * ADR-095 §2 — en «Elijo yo» y «Pido ofertas» aceptar es postular: la oferta
 * queda `postulada` y no hay asignación hasta que el generador elige.
 */
export interface PostulacionResult {
  postulada: true;
  offer: OfferRow;
  tripId: string;
}

export type AcceptOfferResult = AsignacionResult | PostulacionResult;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Aceptar oferta — atómico:
 *   1. Verifica offer existe, pertenece a la empresa, está pendiente y no expirada.
 *   2. Update offer.estado='aceptada', respondido_en=now, canal_respuesta='web'.
 *   3. Crea Assignment (estado='asignado'). UNIQUE (viaje_id) en DB previene
 *      race condition: si dos transportistas aceptan al mismo tiempo, el
 *      segundo rompe con error de constraint y el route layer lo mapea a
 *      409 already_assigned.
 *   4. Las demás offers del mismo viaje pasan a 'reemplazada'.
 *   5. trip.estado = 'asignado'.
 *   6. Insert eventos_viaje: asignacion_creada + oferta_aceptada.
 *
 * En una carga con forma `elijo_yo` (ADR-095 §2) los pasos 2 a 6 cambian: la
 * oferta queda `postulada`, el viaje pasa a `esperando_eleccion` y no se crea
 * asignación. La crea `elegirPostulante` (eleccion-transportista.ts).
 */
interface AcceptOfferOptions {
  db: Db;
  logger: Logger;
  offerId: string;
  empresaId: string;
  userId: string;
  /**
   * ADR-095 §3 — lo que el transportista quiere recibir. Obligatorio en una
   * carga «Pido ofertas»; en las demás formas no se usa.
   */
  precioNetoClp?: number | undefined;
  /**
   * Phase 5 PR-L3 — Deps para enviar el link público de tracking al
   * shipper post-commit fire-and-forget. Si undefined, no se intenta
   * el envío (dev local, tests).
   */
  notifyTrackingLink?: NotifyTrackingLinkDeps;
  /**
   * seguimiento-por-correo — Deps para enviar el mismo link por correo al
   * generador y al destinatario. Canal independiente del WhatsApp.
   */
  notifyTrackingLinkEmail?: NotifyTrackingLinkEmailDeps;
}

export async function acceptOffer(opts: AcceptOfferOptions): Promise<AcceptOfferResult> {
  return await withBusinessSpan(
    {
      name: 'offer.accept',
      attributes: {
        'booster.offer_id': opts.offerId,
        'booster.empresa_id': opts.empresaId,
        'booster.user_id': opts.userId,
      },
    },
    async (span) => {
      const result = await acceptOfferInner(opts);
      if (result.postulada) {
        setResultAttributes(span, {
          'booster.trip_id': result.tripId,
          'booster.offer.postulada': true,
        });
        return result;
      }
      setResultAttributes(span, {
        'booster.trip_id': result.assignment.tripId,
        'booster.assignment_id': result.assignment.id,
        'booster.offer.superseded_count': result.supersededOfferIds.length,
        'booster.offer.agreed_price_clp': result.assignment.agreedPriceClp ?? undefined,
      });
      return result;
    },
  );
}

/**
 * Crea la asignación de una oferta ya marcada como ganadora, dentro de la
 * transacción de quien llama y con la fila del viaje tomada: la asignación,
 * su ruta, las demás ofertas sin efecto, el viaje en `asignado` y el evento
 * `asignacion_creada`. La comparten aceptar (forma automática) y elegir
 * (ADR-095 §2): en las cuatro formas el viaje asignado nace igual.
 */
export async function asignarOfertaEnTx(
  tx: Tx,
  opts: {
    offer: Pick<
      OfferRow,
      'id' | 'tripId' | 'empresaId' | 'suggestedVehicleId' | 'proposedPriceClp'
    >;
    /** Quién dispara la asignación. NULL si la cierra el sistema (plazo vencido). */
    userId: string | null;
    now: Date;
    /** Estado en que debe estar el viaje: CAS del paso a `asignado`. */
    estadoViajeDesde: 'ofertas_enviadas' | 'esperando_eleccion';
    source: 'web' | 'sistema';
    /**
     * ADR-095 §3 — en «Pido ofertas» el precio del viaje se fija al elegir:
     * queda en la carga en la misma escritura que la deja asignada.
     */
    precioViajeClp?: number | null;
  },
): Promise<{ assignment: AssignmentRow; supersededOfferIds: string[] }> {
  const { offer, userId, now, estadoViajeDesde, source } = opts;
  // Lo que recibe el transportista. Solo una invitación de «Pido ofertas» sin
  // responder no lo tiene, y esa nunca llega a asignarse.
  const acordadoClp = offer.proposedPriceClp;
  if (acordadoClp === null) {
    throw new Error(`la oferta ${offer.id} no tiene precio: no se puede asignar`);
  }

  // Crear assignment. UNIQUE (viaje_id) protege contra race.
  // Phase 5 PR-L1 — generamos `publicTrackingToken` UUID v4 al insert
  // para habilitar el tracking público del consignee/shipper sin auth
  // (futuro WhatsApp template + página /tracking/:token).
  //
  // ADR-095 §4: si la carga viene de un desistimiento, la asignación nueva
  // hereda el enlace de la anterior, para que el destinatario no lo pierda.
  const heredada = await soltarEnlaceDeSeguimiento(tx, { tripId: offer.tripId, now });
  const [assignment] = await tx
    .insert(assignments)
    .values({
      tripId: offer.tripId,
      offerId: offer.id,
      empresaId: offer.empresaId,
      vehicleId: offer.suggestedVehicleId ?? null,
      status: 'asignado',
      agreedPriceClp: acordadoClp,
      acceptedAt: now,
      publicTrackingToken: heredada?.token ?? randomUUID(),
      trackingTokenExpiresAt: heredada?.expira ?? null,
    })
    .returning();
  if (!assignment) {
    throw new Error('Insert assignment returned no row');
  }

  // La ruta de dos paradas del servicio (ADR-088). Misma transacción:
  // no existe una asignación nueva sin ruta.
  await crearRutaDeAsignacion(tx, { assignment, userId });

  // Otras offers del mismo trip pasan a reemplazada: las pendientes y, en
  // «Elijo yo», las postulaciones que el generador no eligió.
  // rls-allowlist: supersede de ofertas hermanas del mismo trip (offer.tripId ya validado) (rls-viabilidad §2)
  const supersededRows = await tx
    .update(offers)
    .set({ status: 'reemplazada', postulacionViva: false, updatedAt: now })
    .where(
      and(
        eq(offers.tripId, offer.tripId),
        ne(offers.id, offer.id),
        inArray(offers.status, ['pendiente', 'postulada']),
      ),
    )
    .returning({ id: offers.id });

  // trip → asignado. CAS por estado: redundante con el FOR UPDATE de quien
  // llama, pero deja el invariante en el SQL (defensa si alguien quita el
  // lock — mismo patrón que admin-cobra-hoy).
  const aAsignado = await tx
    .update(trips)
    .set({
      status: 'asignado',
      updatedAt: now,
      ...(opts.precioViajeClp != null ? { proposedPriceClp: opts.precioViajeClp } : {}),
    })
    .where(and(eq(trips.id, offer.tripId), eq(trips.status, estadoViajeDesde)))
    .returning({ id: trips.id });
  if (!aAsignado[0]) {
    throw new TripNotAcceptableError(offer.tripId, 'status_changed_concurrently');
  }

  await tx.insert(tripEvents).values({
    tripId: offer.tripId,
    assignmentId: assignment.id,
    eventType: 'asignacion_creada',
    payload: {
      assignment_id: assignment.id,
      empresa_id: offer.empresaId,
      vehicle_id: assignment.vehicleId,
      agreed_price_clp: assignment.agreedPriceClp,
    },
    source,
    recordedByUserId: userId,
  });

  return { assignment, supersededOfferIds: supersededRows.map((r) => r.id) };
}

async function acceptOfferInner(opts: AcceptOfferOptions): Promise<AcceptOfferResult> {
  const { db, logger, offerId, empresaId, userId, precioNetoClp } = opts;

  const result = await db.transaction(async (tx): Promise<AcceptOfferResult> => {
    // 1. Cargar y validar offer.
    const offerRows = await tx.select().from(offers).where(eq(offers.id, offerId)).limit(1);
    const offer = offerRows[0];
    if (!offer) {
      throw new OfferNotFoundError(offerId);
    }
    if (offer.empresaId !== empresaId) {
      throw new OfferNotOwnedError(offerId, empresaId);
    }
    if (offer.status !== 'pendiente') {
      throw new OfferNotPendingError(offerId, offer.status);
    }
    if (offer.expiresAt.getTime() < Date.now()) {
      throw new OfferExpiredError(offerId);
    }

    // 1b. Guard del trip con lock de fila: serializa contra la
    // cancelación del shipper (que también toma FOR UPDATE sobre el
    // trip). Solo 'ofertas_enviadas' es aceptable — un trip cancelado,
    // expirado o ya asignado rechaza el accept con 409 en el route.
    // rls-allowlist: accept de oferta scoped por offer.tripId ya validado (rls-viabilidad §2)
    const tripRows = await tx
      .select({
        id: trips.id,
        status: trips.status,
        formaAsignacion: trips.formaAsignacion,
        comisionPctAplicada: trips.comisionPctAplicada,
        precioMaximoClp: trips.precioMaximoClp,
      })
      .from(trips)
      .where(eq(trips.id, offer.tripId))
      .for('update')
      .limit(1);
    const trip = tripRows[0];
    if (!trip) {
      throw new TripNotAcceptableError(offer.tripId, 'missing');
    }
    // ADR-095 §2: en «Elijo yo» y «Pido ofertas» aceptar es postular, y se
    // puede mientras la carga tenga ofertas enviadas o ya espere la elección.
    const postula = eligeElGenerador(trip.formaAsignacion);
    // Legalidad: tabla del package (ADR-061). En la forma automática equivale
    // al check histórico status==='ofertas_enviadas'.
    if (
      !esEstadoViaje(trip.status) ||
      !(postula ? aceptaPostulacion(trip.status) : esAceptableOferta(trip.status))
    ) {
      throw new TripNotAcceptableError(offer.tripId, trip.status);
    }

    // 1c. Revalidar la oferta DESPUÉS del lock del viaje (editar-anular-cargas
    // PR1). La lectura del paso 1 es anterior al lock: entre medio otra tx
    // pudo invalidarla (edición que vuelve a ofertar, anulación). Se relee
    // con su propio lock y se vuelve a exigir pendiente y vigente.
    const ofertaBloqueada = (
      await tx
        .select({ status: offers.status, expiresAt: offers.expiresAt })
        .from(offers)
        .where(and(eq(offers.id, offerId), eq(offers.empresaId, empresaId)))
        .for('update')
        .limit(1)
    )[0];
    if (!ofertaBloqueada || ofertaBloqueada.status !== 'pendiente') {
      throw new OfferNotPendingError(offerId, ofertaBloqueada?.status ?? 'missing');
    }
    if (ofertaBloqueada.expiresAt.getTime() < Date.now()) {
      throw new OfferExpiredError(offerId);
    }

    const now = new Date();

    if (postula) {
      // ADR-095 §3: en «Pido ofertas» la postulación lleva lo que el
      // transportista quiere recibir, comprobado contra el tope de la carga.
      const netoOfertado =
        trip.formaAsignacion === 'pido_ofertas' ? exigirPrecioDeOferta(trip, precioNetoClp) : null;
      const [postulada] = await tx
        .update(offers)
        .set({
          status: 'postulada',
          postulacionViva: true,
          ...(netoOfertado !== null ? { proposedPriceClp: netoOfertado } : {}),
          respondedAt: now,
          responseChannel: 'web',
          updatedAt: now,
        })
        .where(and(eq(offers.id, offerId), eq(offers.status, 'pendiente')))
        .returning();
      if (!postulada) {
        throw new OfferNotPendingError(offerId, 'cambiada');
      }
      // La primera postulación deja la carga esperando la elección.
      if (trip.status === 'ofertas_enviadas') {
        assertTransicion(trip.status, 'esperando_eleccion');
        // rls-allowlist: CAS de estado del viaje bloqueado arriba, scoped por su id.
        await tx
          .update(trips)
          .set({ status: 'esperando_eleccion', updatedAt: now })
          .where(and(eq(trips.id, offer.tripId), eq(trips.status, 'ofertas_enviadas')));
      }
      await tx.insert(tripEvents).values({
        tripId: offer.tripId,
        eventType: 'postulacion_recibida',
        payload: { offer_id: offer.id, empresa_id: empresaId },
        source: 'web',
        recordedByUserId: userId,
      });
      logger.info({ offerId, tripId: offer.tripId, empresaId, userId }, 'postulación recibida');
      return { postulada: true, offer: postulada, tripId: offer.tripId };
    }

    // 2. Marcar offer aceptada, con CAS sobre `pendiente`: el UPDATE solo
    // aplica si la oferta sigue pendiente, aunque algo se cuele entre la
    // relectura y este punto.
    const [acceptedOffer] = await tx
      .update(offers)
      .set({
        status: 'aceptada',
        respondedAt: now,
        responseChannel: 'web',
        updatedAt: now,
      })
      .where(and(eq(offers.id, offerId), eq(offers.status, 'pendiente')))
      .returning();
    if (!acceptedOffer) {
      throw new OfferNotPendingError(offerId, 'cambiada');
    }

    // 3 a 5. Asignación, ruta, ofertas hermanas y viaje en `asignado`.
    const { assignment, supersededOfferIds } = await asignarOfertaEnTx(tx, {
      offer,
      userId,
      now,
      estadoViajeDesde: 'ofertas_enviadas',
      source: 'web',
    });

    // 6. Audit: la oferta aceptada (el evento `asignacion_creada` ya quedó).
    await tx.insert(tripEvents).values({
      tripId: offer.tripId,
      assignmentId: assignment.id,
      eventType: 'oferta_aceptada',
      payload: {
        offer_id: offer.id,
        empresa_id: empresaId,
        superseded_count: supersededOfferIds.length,
      },
      source: 'web',
      recordedByUserId: userId,
    });

    logger.info(
      {
        offerId: offer.id,
        assignmentId: assignment.id,
        tripId: offer.tripId,
        empresaId,
        userId,
        supersededCount: supersededOfferIds.length,
      },
      'offer accepted',
    );

    return { postulada: false, offer: acceptedOffer, assignment, supersededOfferIds };
  });

  if (!result.postulada) {
    await efectosTrasAsignar(opts, result.assignment);
  }
  return result;
}

/**
 * Lo que sigue a una asignación ya confirmada en la base: huella estimada,
 * enlace de seguimiento y ruta ecoeficiente. Cada paso es independiente y
 * ninguno revierte la asignación si falla. Lo comparten aceptar y elegir.
 */
export async function efectosTrasAsignar(
  opts: Pick<
    AcceptOfferOptions,
    'db' | 'logger' | 'notifyTrackingLink' | 'notifyTrackingLinkEmail'
  >,
  assignment: AssignmentRow,
): Promise<void> {
  const { db, logger, notifyTrackingLink, notifyTrackingLinkEmail } = opts;

  // Cálculo de métricas de carbono — fire-and-forget post-commit. Si
  // falla, queda assignment sin métricas (recalculable después por cron
  // o admin); no bloquea el accept response al carrier.
  try {
    const metricas = await calcularMetricasEstimadas({
      db,
      logger,
      tripId: assignment.tripId,
      vehicleId: assignment.vehicleId || null,
      // ADR-038: Routes API via ADC. GOOGLE_CLOUD_PROJECT activa la
      // llamada (distancia más precisa, traffic-aware). Si está ausente,
      // fallback a la tabla pre-computada Chile.
      routesProjectId: config.GOOGLE_CLOUD_PROJECT,
    });
    logger.info(
      {
        tripId: assignment.tripId,
        assignmentId: assignment.id,
        metodoPrecision: metricas.emisiones.metodoPrecision,
        emisionesKgco2eWtw: metricas.emisiones.emisionesKgco2eWtw,
        intensidadGco2ePorTonKm: metricas.emisiones.intensidadGco2ePorTonKm,
      },
      'metricas estimadas calculadas tras accept',
    );
  } catch (err) {
    logger.error(
      { err, tripId: assignment.tripId, assignmentId: assignment.id },
      'fallo calcular metricas estimadas tras accept (asignacion creada igual; recalcular despues)',
    );
  }

  // Phase 5 PR-L3 — enviar link público de tracking al shipper.
  // Fire-and-forget: si Twilio falla, el accept de oferta ya está
  // commiteado y no lo revertimos. Skip silencioso si Meta aún no
  // aprobó el template (Content SID con placeholder ROTATE_ME).
  if (notifyTrackingLink) {
    try {
      await notifyTrackingLinkAtAssignment(notifyTrackingLink, { assignmentId: assignment.id });
    } catch (err) {
      logger.error(
        { err, assignmentId: assignment.id },
        'fallo despachar tracking link tras accept (sin impacto en assignment)',
      );
    }
  }

  // seguimiento-por-correo — el mismo link por correo. Fire-and-forget e
  // independiente del WhatsApp: si uno falla, el otro sale igual.
  if (notifyTrackingLinkEmail) {
    try {
      await notifyTrackingLinkEmailAtAssignment(notifyTrackingLinkEmail, {
        assignmentId: assignment.id,
      });
    } catch (err) {
      logger.error(
        { err, assignmentId: assignment.id },
        'fallo despachar tracking link por correo tras accept (sin impacto en assignment)',
      );
    }
  }

  // Phase 1 PR-H5b — capturar y persistir polyline eco-ruta para que
  // GET /assignments/:id/eco-route sirva el polyline desde DB sin
  // re-fetch a Routes API en cada visita del driver. Fire-and-forget:
  // si Routes API falla acá, el assignment queda con
  // eco_route_polyline_encoded=null y el endpoint hace fallback live.
  try {
    await persistEcoRoutePolyline({
      db,
      logger,
      assignmentId: assignment.id,
      ...(config.GOOGLE_CLOUD_PROJECT ? { routesProjectId: config.GOOGLE_CLOUD_PROJECT } : {}),
    });
  } catch (err) {
    logger.error(
      { err, assignmentId: assignment.id },
      'fallo persistir eco-route polyline tras accept (sin impacto en assignment)',
    );
  }
}

/**
 * Rechazar oferta — atómico, mucho más simple:
 *   1. Validar offer existe, pertenece, está pendiente.
 *   2. Marcar estado='rechazada' con razón opcional.
 *   3. Audit trip_event.
 *
 * NO cambiamos trip.estado — otros transportistas pueden todavía aceptar.
 * Si todas las offers terminan en rechazada/expirada sin assignment, un
 * job posterior marca el trip como `expirado`.
 */
interface RejectOfferOptions {
  db: Db;
  logger: Logger;
  offerId: string;
  empresaId: string;
  userId: string;
  reason: string | undefined;
}

export async function rejectOffer(opts: RejectOfferOptions): Promise<OfferRow> {
  return await withBusinessSpan(
    {
      name: 'offer.reject',
      attributes: {
        'booster.offer_id': opts.offerId,
        'booster.empresa_id': opts.empresaId,
        'booster.user_id': opts.userId,
        // El motivo es texto libre del carrier → solo registramos si vino,
        // no el contenido (evita PII/datos libres en el atributo).
        'booster.offer.has_reason': opts.reason !== undefined,
      },
    },
    async (span) => {
      const rejected = await rejectOfferInner(opts);
      setResultAttributes(span, {
        'booster.trip_id': rejected.tripId,
        'booster.offer.status': rejected.status,
      });
      return rejected;
    },
  );
}

async function rejectOfferInner(opts: RejectOfferOptions): Promise<OfferRow> {
  const { db, logger, offerId, empresaId, userId, reason } = opts;

  return await db.transaction(async (tx) => {
    const offerRows = await tx.select().from(offers).where(eq(offers.id, offerId)).limit(1);
    const offer = offerRows[0];
    if (!offer) {
      throw new OfferNotFoundError(offerId);
    }
    if (offer.empresaId !== empresaId) {
      throw new OfferNotOwnedError(offerId, empresaId);
    }
    if (offer.status !== 'pendiente') {
      throw new OfferNotPendingError(offerId, offer.status);
    }

    const now = new Date();
    const [rejected] = await tx
      .update(offers)
      .set({
        status: 'rechazada',
        respondedAt: now,
        responseChannel: 'web',
        ...(reason ? { rejectionReason: reason } : {}),
        updatedAt: now,
      })
      .where(eq(offers.id, offerId))
      .returning();
    if (!rejected) {
      throw new Error('Update offer returned no row');
    }

    await tx.insert(tripEvents).values({
      tripId: offer.tripId,
      eventType: 'oferta_rechazada',
      payload: {
        offer_id: offer.id,
        empresa_id: empresaId,
        ...(reason ? { reason } : {}),
      },
      source: 'web',
      recordedByUserId: userId,
    });

    logger.info(
      {
        offerId: offer.id,
        tripId: offer.tripId,
        empresaId,
        userId,
        reason,
      },
      'offer rejected',
    );

    return rejected;
  });
}
