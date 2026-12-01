import type { Logger } from '@booster-ai/logger';
import {
  DIAS_VENTANA_DESISTIMIENTOS,
  FORMAS_CON_ELECCION,
  eligeElGenerador,
  modalidadPorPlazo,
  plazoEleccion,
} from '@booster-ai/matching-algorithm';
import {
  assertTransicion,
  esElegiblePorGenerador,
  esEstadoViaje,
} from '@booster-ai/trip-state-machine';
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  type AssignmentRow,
  assignments,
  desistimientosTransportista,
  empresas,
  offers,
  tripEvents,
  trips,
  vehicles,
} from '../db/schema.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { desistimientoCuenta } from './desistimiento-transportista.js';
import type { NotifyTrackingLinkEmailDeps } from './notify-tracking-link-email.js';
import type { NotifyTrackingLinkDeps } from './notify-tracking-link.js';
import { asignarOfertaEnTx, efectosTrasAsignar } from './offer-actions.js';
import { precioViajeDePostulacion } from './precio-postulacion.js';

/**
 * «Elijo yo» y «Pido ofertas» (ADR-095 §2 y §3;
 * `.specs/asignacion-el-generador-elige`, frentes 3 y 6): los transportistas
 * postulan (`acceptOffer`) y acá el generador ve a los postulantes y elige, el
 * transportista retira su postulación y el sistema cierra el plazo.
 *
 * En «Pido ofertas» cada postulación trae lo que el transportista quiere
 * recibir. El generador solo ve el precio del viaje que sale de ahí, y al
 * elegir ese precio queda en la carga.
 *
 * Todas las escrituras toman el bloqueo de la fila del viaje, como aceptar,
 * reclamar y cancelar: elegir, retirar y el vencimiento compiten por la
 * misma carga y solo una gana.
 */

/** Cargas que cierra una corrida del vencimiento de plazos. */
export const TOPE_PLAZOS_POR_CORRIDA = 200;

const DIA_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Postulantes
// ---------------------------------------------------------------------------

export interface Postulante {
  ofertaId: string;
  empresaId: string;
  empresaNombre: string;
  /** Viajes entregados por la empresa en Booster, con cualquier generador. */
  viajesEnBooster: number;
  /** Desistimientos tardíos de los últimos 90 días, sin causa acreditada. */
  desistimientosTardios: number;
  /** El matching lo vio yendo hacia el origen. NULL = sin dato. */
  retornoConCarga: boolean | null;
  /** El camión sugerido tiene equipo Teltonika. NULL = sin camión sugerido. */
  camionConTeltonika: boolean | null;
  puntaje: number;
  postuladoEn: Date | null;
  /**
   * «Pido ofertas»: el precio del viaje de esta postulación, lo que pagaría
   * el generador sin IVA. NULL en las demás formas. Nunca lo que pidió el
   * transportista.
   */
  precioViajeClp: number | null;
}

export type ListarPostulantesResult =
  | {
      ok: true;
      viaje: { estado: string; forma: string; plazoHasta: Date | null };
      postulantes: Postulante[];
    }
  | { ok: false; code: 'trip_not_found' };

export async function listarPostulantes(opts: {
  db: Db;
  tripId: string;
  generadorEmpresaId: string;
  ahora?: Date;
}): Promise<ListarPostulantesResult> {
  const { db, tripId, generadorEmpresaId } = opts;
  const ahora = opts.ahora ?? new Date();

  const [viaje] = await db
    .select({
      status: trips.status,
      formaAsignacion: trips.formaAsignacion,
      plazoEleccionHasta: trips.plazoEleccionHasta,
      comisionPctAplicada: trips.comisionPctAplicada,
      precioMaximoClp: trips.precioMaximoClp,
    })
    .from(trips)
    .where(and(eq(trips.id, tripId), eq(trips.generadorCargaEmpresaId, generadorEmpresaId)))
    .limit(1);
  if (!viaje) {
    return { ok: false, code: 'trip_not_found' };
  }

  // rls-allowlist: postulaciones del viaje ya filtrado arriba por la empresa generadora.
  const filas = await db
    .select({
      ofertaId: offers.id,
      empresaId: offers.empresaId,
      empresaNombre: empresas.legalName,
      retornoConCarga: offers.retornoConCarga,
      puntaje: offers.score,
      postuladoEn: offers.respondedAt,
      netoOfertadoClp: offers.proposedPriceClp,
      vehiculoId: vehicles.id,
      teltonikaImei: vehicles.teltonikaImei,
      teltonikaImeiEspejo: vehicles.teltonikaImeiEspejo,
    })
    .from(offers)
    .innerJoin(empresas, eq(empresas.id, offers.empresaId))
    .leftJoin(vehicles, eq(vehicles.id, offers.suggestedVehicleId))
    .where(and(eq(offers.tripId, tripId), eq(offers.status, 'postulada')))
    // El orden del matching; a igual puntaje, quien postuló primero.
    .orderBy(desc(offers.score), asc(offers.respondedAt), asc(offers.id));

  const empresaIds = [...new Set(filas.map((f) => f.empresaId))];
  const viajes = new Map<string, number>();
  const tardios = new Map<string, number>();
  if (empresaIds.length > 0) {
    // rls-allowlist: conteo de viajes entregados de las empresas postulantes de este viaje (dato que ADR-095 muestra al generador).
    const entregados = await db
      .select({ empresaId: assignments.empresaId, n: sql<number>`count(*)::int` })
      .from(assignments)
      .where(and(inArray(assignments.empresaId, empresaIds), eq(assignments.status, 'entregado')))
      .groupBy(assignments.empresaId);
    for (const fila of entregados) {
      viajes.set(fila.empresaId, fila.n);
    }
    // rls-allowlist: desistimientos tardíos de las empresas postulantes de este viaje (dato que ADR-095 muestra al generador).
    const desistidos = await db
      .select({
        empresaId: desistimientosTransportista.empresaId,
        n: sql<number>`count(*)::int`,
      })
      .from(desistimientosTransportista)
      .where(
        and(
          inArray(desistimientosTransportista.empresaId, empresaIds),
          gte(
            desistimientosTransportista.desistidoEn,
            new Date(ahora.getTime() - DIAS_VENTANA_DESISTIMIENTOS * DIA_MS),
          ),
          // Tardío y sin causa acreditada ni pendiente (decisión 7 de la spec).
          desistimientoCuenta,
        ),
      )
      .groupBy(desistimientosTransportista.empresaId);
    for (const fila of desistidos) {
      tardios.set(fila.empresaId, fila.n);
    }
  }

  return {
    ok: true,
    viaje: {
      estado: viaje.status,
      forma: viaje.formaAsignacion,
      plazoHasta: viaje.plazoEleccionHasta,
    },
    postulantes: filas.map((f) => ({
      ofertaId: f.ofertaId,
      empresaId: f.empresaId,
      empresaNombre: f.empresaNombre,
      viajesEnBooster: viajes.get(f.empresaId) ?? 0,
      desistimientosTardios: tardios.get(f.empresaId) ?? 0,
      retornoConCarga: f.retornoConCarga,
      camionConTeltonika: f.vehiculoId ? Boolean(f.teltonikaImei || f.teltonikaImeiEspejo) : null,
      puntaje: f.puntaje,
      postuladoEn: f.postuladoEn,
      precioViajeClp: precioViajeDePostulacion(viaje, f.netoOfertadoClp),
    })),
  };
}

// ---------------------------------------------------------------------------
// Elegir
// ---------------------------------------------------------------------------

export type ElegirPostulanteResult =
  | { ok: true; assignment: AssignmentRow; reemplazadas: string[]; forma: string }
  | { ok: false; code: 'trip_not_found' }
  | { ok: false; code: 'trip_no_elegible'; estado: string }
  | { ok: false; code: 'postulacion_no_encontrada' };

interface ElegirOptions {
  db: Db;
  logger: Logger;
  tripId: string;
  /** Empresa generadora que elige. NULL solo cuando cierra el sistema. */
  generadorEmpresaId: string | null;
  offerId: string;
  userId: string | null;
  origen: 'generador' | 'plazo_vencido';
  notifyTrackingLink?: NotifyTrackingLinkDeps;
  notifyTrackingLinkEmail?: NotifyTrackingLinkEmailDeps;
}

/**
 * El generador elige a un postulante: la oferta queda `elegida`, se crea la
 * asignación por el mismo camino que una aceptación y las demás postulaciones
 * quedan sin efecto. Atómico; dos elecciones a la vez dejan una sola
 * asignación.
 */
export async function elegirPostulante(opts: ElegirOptions): Promise<ElegirPostulanteResult> {
  return await withBusinessSpan(
    {
      name: 'asignacion.elegir',
      attributes: { 'booster.trip_id': opts.tripId, 'booster.asignacion.origen': opts.origen },
    },
    async (span) => {
      const r = await elegirInner(opts);
      setResultAttributes(span, {
        'booster.asignacion.resultado': r.ok ? 'asignada' : r.code,
        'booster.assignment_id': r.ok ? r.assignment.id : undefined,
      });
      if (r.ok) {
        await efectosTrasAsignar(opts, r.assignment);
      }
      return r;
    },
  );
}

async function elegirInner(opts: ElegirOptions): Promise<ElegirPostulanteResult> {
  const { db, logger, tripId, generadorEmpresaId, offerId, userId, origen } = opts;

  return await db.transaction(async (tx): Promise<ElegirPostulanteResult> => {
    // rls-allowlist: elección scoped por tripId y, si elige un generador, por su empresa (comparada abajo).
    const [viaje] = await tx
      .select({
        id: trips.id,
        status: trips.status,
        generadorEmpresaId: trips.generadorCargaEmpresaId,
        formaAsignacion: trips.formaAsignacion,
        comisionPctAplicada: trips.comisionPctAplicada,
        precioMaximoClp: trips.precioMaximoClp,
      })
      .from(trips)
      .where(eq(trips.id, tripId))
      .for('update')
      .limit(1);
    if (
      !viaje ||
      (generadorEmpresaId !== null && viaje.generadorEmpresaId !== generadorEmpresaId)
    ) {
      return { ok: false, code: 'trip_not_found' };
    }
    if (!esEstadoViaje(viaje.status) || !esElegiblePorGenerador(viaje.status)) {
      return { ok: false, code: 'trip_no_elegible', estado: viaje.status };
    }

    const now = new Date();
    // rls-allowlist: postulación del viaje bloqueado arriba, scoped por viaje_id.
    const [elegida] = await tx
      .update(offers)
      .set({ status: 'elegida', updatedAt: now })
      .where(and(eq(offers.id, offerId), eq(offers.tripId, tripId), eq(offers.status, 'postulada')))
      .returning();
    if (!elegida) {
      return { ok: false, code: 'postulacion_no_encontrada' };
    }

    assertTransicion(viaje.status, 'asignado');
    const { assignment, supersededOfferIds } = await asignarOfertaEnTx(tx, {
      offer: elegida,
      userId,
      now,
      estadoViajeDesde: 'esperando_eleccion',
      source: origen === 'generador' ? 'web' : 'sistema',
      // «Pido ofertas»: el precio del viaje queda fijado al elegir.
      precioViajeClp: precioViajeDePostulacion(viaje, elegida.proposedPriceClp),
    });

    await tx.insert(tripEvents).values({
      tripId,
      assignmentId: assignment.id,
      eventType: 'transportista_elegido',
      payload: {
        offer_id: elegida.id,
        empresa_id: elegida.empresaId,
        forma: viaje.formaAsignacion,
        origen,
        postulaciones_sin_efecto: supersededOfferIds.length,
      },
      source: origen === 'generador' ? 'web' : 'sistema',
      recordedByUserId: userId,
    });

    logger.info(
      { tripId, offerId, assignmentId: assignment.id, empresaId: elegida.empresaId, origen },
      'transportista elegido',
    );
    return { ok: true, assignment, reemplazadas: supersededOfferIds, forma: viaje.formaAsignacion };
  });
}

// ---------------------------------------------------------------------------
// Retirar una postulación
// ---------------------------------------------------------------------------

export type RetirarPostulacionResult =
  | { ok: true }
  | { ok: false; code: 'offer_not_found' | 'offer_forbidden' }
  | { ok: false; code: 'no_postulada'; status: string };

/** ADR-095 §2: el transportista retira su postulación mientras no fue elegida. */
export async function retirarPostulacion(opts: {
  db: Db;
  logger: Logger;
  offerId: string;
  empresaId: string;
  userId: string;
}): Promise<RetirarPostulacionResult> {
  const { db, logger, offerId, empresaId, userId } = opts;

  return await db.transaction(async (tx): Promise<RetirarPostulacionResult> => {
    // rls-allowlist: lectura de la oferta por id; la pertenencia a la empresa activa se compara abajo.
    const [oferta] = await tx
      .select({ tripId: offers.tripId, empresaId: offers.empresaId })
      .from(offers)
      .where(eq(offers.id, offerId))
      .limit(1);
    if (!oferta) {
      return { ok: false, code: 'offer_not_found' };
    }
    if (oferta.empresaId !== empresaId) {
      return { ok: false, code: 'offer_forbidden' };
    }

    // El bloqueo del viaje serializa el retiro contra la elección.
    // rls-allowlist: bloqueo del viaje de la oferta ya validada como propia.
    await tx.select({ id: trips.id }).from(trips).where(eq(trips.id, oferta.tripId)).for('update');

    const now = new Date();
    const [retirada] = await tx
      .update(offers)
      .set({ status: 'retirada', postulacionViva: false, updatedAt: now })
      .where(
        and(
          eq(offers.id, offerId),
          eq(offers.empresaId, empresaId),
          eq(offers.status, 'postulada'),
        ),
      )
      .returning({ id: offers.id });
    if (!retirada) {
      const [actual] = await tx
        .select({ status: offers.status })
        .from(offers)
        .where(and(eq(offers.id, offerId), eq(offers.empresaId, empresaId)))
        .limit(1);
      return { ok: false, code: 'no_postulada', status: actual?.status ?? 'missing' };
    }

    await tx.insert(tripEvents).values({
      tripId: oferta.tripId,
      eventType: 'postulacion_retirada',
      payload: { offer_id: offerId, empresa_id: empresaId },
      source: 'web',
      recordedByUserId: userId,
    });
    logger.info({ offerId, tripId: oferta.tripId, empresaId, userId }, 'postulación retirada');
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Vencimiento del plazo para elegir
// ---------------------------------------------------------------------------

export interface CerrarPlazosResultado {
  /** Cargas inmediatas asignadas al primer postulante del orden. */
  asignadas: string[];
  /** Cargas programadas que vuelven a buscar transportista: hay que correr el matching. */
  reabiertas: string[];
  /** Cargas sin postulantes al vencer el plazo. */
  expiradas: string[];
}

type Cierre =
  | { tipo: 'nada' }
  | { tipo: 'asignada'; assignment: AssignmentRow }
  | { tipo: 'reabierta' }
  | { tipo: 'expirada' };

/**
 * Cierra las cargas «Elijo yo» y «Pido ofertas» cuyo plazo para elegir venció
 * (ADR-095, decisión 2 del PO). En «Pido ofertas» el primero del orden es el
 * del matching, no el más barato (decisión 4), y se asigna con su precio:
 *
 *   - con postulantes y carga inmediata: se asigna al primero del orden;
 *   - con postulantes y carga programada: las postulaciones vencen y la carga
 *     vuelve a buscar transportista con un plazo nuevo (quien llama corre el
 *     matching de las `reabiertas`);
 *   - sin postulantes: la carga pasa a `expirado`.
 *
 * Idempotente. Una carga automática nunca entra.
 */
export async function cerrarPlazosDeEleccion(opts: {
  db: Db;
  logger: Logger;
  ahora?: Date;
  tope?: number;
  notifyTrackingLink?: NotifyTrackingLinkDeps;
  notifyTrackingLinkEmail?: NotifyTrackingLinkEmailDeps;
}): Promise<CerrarPlazosResultado> {
  const { db, logger } = opts;
  const ahora = opts.ahora ?? new Date();

  // rls-allowlist: trabajo de plataforma sin empresa activa; recorre las cargas en que elige el generador, de todas las empresas, por estado y plazo.
  const candidatas = await db
    .select({ id: trips.id })
    .from(trips)
    .where(
      and(
        inArray(trips.formaAsignacion, [...FORMAS_CON_ELECCION]),
        inArray(trips.status, ['ofertas_enviadas', 'esperando_eleccion']),
        isNotNull(trips.plazoEleccionHasta),
        lt(trips.plazoEleccionHasta, ahora),
      ),
    )
    .orderBy(asc(trips.plazoEleccionHasta), asc(trips.id))
    .limit(opts.tope ?? TOPE_PLAZOS_POR_CORRIDA);

  const resultado: CerrarPlazosResultado = { asignadas: [], reabiertas: [], expiradas: [] };

  for (const { id } of candidatas) {
    const cierre = await db.transaction(async (tx): Promise<Cierre> => {
      // rls-allowlist: relectura con bloqueo de la carga candidata, scoped por su id.
      const [viaje] = await tx.select().from(trips).where(eq(trips.id, id)).for('update').limit(1);
      if (
        !viaje ||
        !eligeElGenerador(viaje.formaAsignacion) ||
        (viaje.status !== 'ofertas_enviadas' && viaje.status !== 'esperando_eleccion') ||
        !viaje.plazoEleccionHasta ||
        viaje.plazoEleccionHasta.getTime() >= ahora.getTime()
      ) {
        return { tipo: 'nada' };
      }

      // rls-allowlist: postulaciones de la carga bloqueada arriba, scoped por viaje_id.
      const postuladas = await tx
        .select()
        .from(offers)
        .where(and(eq(offers.tripId, id), eq(offers.status, 'postulada')))
        .orderBy(desc(offers.score), asc(offers.respondedAt), asc(offers.id));
      const primera = postuladas[0];
      const inmediata =
        viaje.pickupWindowStart !== null &&
        modalidadPorPlazo({
          publicadaEn: viaje.createdAt,
          inicioVentana: viaje.pickupWindowStart,
        }) === 'inmediata';

      const vencido = (desenlace: string, extra: Record<string, unknown> = {}) =>
        tx.insert(tripEvents).values({
          tripId: id,
          eventType: 'plazo_eleccion_vencido',
          payload: { desenlace, postulantes: postuladas.length, ...extra },
          source: 'sistema',
        });

      if (primera && viaje.status === 'esperando_eleccion' && inmediata) {
        // rls-allowlist: postulación ganadora de la carga bloqueada arriba, scoped por su id.
        const [elegida] = await tx
          .update(offers)
          .set({ status: 'elegida', updatedAt: ahora })
          .where(and(eq(offers.id, primera.id), eq(offers.status, 'postulada')))
          .returning();
        if (!elegida) {
          return { tipo: 'nada' };
        }
        const { assignment } = await asignarOfertaEnTx(tx, {
          offer: elegida,
          userId: null,
          now: ahora,
          estadoViajeDesde: 'esperando_eleccion',
          source: 'sistema',
          precioViajeClp: precioViajeDePostulacion(viaje, elegida.proposedPriceClp),
        });
        await vencido('asignada_al_primero', { offer_id: elegida.id });
        return { tipo: 'asignada', assignment };
      }

      // Sin asignar: todas las ofertas vivas de la carga vencen.
      // rls-allowlist: ofertas de la carga bloqueada arriba, scoped por viaje_id.
      await tx
        .update(offers)
        .set({ status: 'expirada', postulacionViva: false, updatedAt: ahora })
        .where(and(eq(offers.tripId, id), inArray(offers.status, ['pendiente', 'postulada'])));

      if (primera && viaje.status === 'esperando_eleccion' && viaje.pickupWindowStart) {
        // Programada: vuelve a buscar transportista con un plazo nuevo, si cabe.
        const plazo = plazoEleccion({
          publicadaEn: ahora,
          inicioVentana: viaje.pickupWindowStart,
        });
        if (plazo.ok) {
          assertTransicion(viaje.status, 'esperando_match');
          // rls-allowlist: CAS de estado de la carga bloqueada arriba, scoped por su id.
          await tx
            .update(trips)
            .set({ status: 'esperando_match', plazoEleccionHasta: plazo.hasta, updatedAt: ahora })
            .where(and(eq(trips.id, id), eq(trips.status, 'esperando_eleccion')));
          await vencido('vuelve_a_buscar', { plazo_nuevo: plazo.hasta.toISOString() });
          return { tipo: 'reabierta' };
        }
      }

      assertTransicion(viaje.status, 'expirado');
      // rls-allowlist: CAS de estado de la carga bloqueada arriba, scoped por su id.
      await tx
        .update(trips)
        .set({ status: 'expirado', updatedAt: ahora })
        .where(and(eq(trips.id, id), eq(trips.status, viaje.status)));
      await vencido('expirada');
      return { tipo: 'expirada' };
    });

    if (cierre.tipo === 'asignada') {
      resultado.asignadas.push(id);
      await efectosTrasAsignar(opts, cierre.assignment);
    } else if (cierre.tipo === 'reabierta') {
      resultado.reabiertas.push(id);
    } else if (cierre.tipo === 'expirada') {
      resultado.expiradas.push(id);
    }
  }

  if (candidatas.length > 0) {
    logger.info(
      {
        asignadas: resultado.asignadas.length,
        reabiertas: resultado.reabiertas.length,
        expiradas: resultado.expiradas.length,
      },
      'plazos de elección cerrados',
    );
  }
  return resultado;
}
