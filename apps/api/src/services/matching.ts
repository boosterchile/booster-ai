import type { Logger } from '@booster-ai/logger';
import {
  type CandidataPorFlota,
  type CarrierCandidateV2,
  MATCHING_CONFIG,
  type NoCandidatesReason,
  type ResultadoRanking,
  type SolicitudRanking,
  type VehicleCandidate,
  compararCandidatas,
  eligeElGenerador,
  puntajeConDesistimientos,
} from '@booster-ai/matching-algorithm';
import { esEstadoViaje, puedeTransicionar } from '@booster-ai/trip-state-machine';
import { and, eq, gte, inArray, isNull, lte, notInArray, or } from 'drizzle-orm';
import { config as appConfig } from '../config.js';
import type { Db } from '../db/client.js';
import {
  type OfferRow,
  empresas,
  offers,
  tripEvents,
  trips,
  vehicles,
  zones,
} from '../db/schema.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { invitadoQueRechazo, invitarDirecta } from './asignacion-directa.js';
import { empresasQueDesistieron, puntosDeDesistimiento } from './desistimiento-transportista.js';
import { type ModoElegibilidad, cargarCandidatasPorCarga } from './matching-elegibilidad.js';
import { type RankeadorMatching, rankeadorLocal } from './matching-ranking.js';
import { buildCandidateV2, lookupCarriersForV2 } from './matching-v2-lookups.js';
import { resolveMatchingV2Weights } from './matching-v2-weights.js';
import { type NotifyOfferDeps, notifyOfferToCarrier } from './notify-offer.js';
import { precioOfertaTransportista } from './precio-oferta.js';

/**
 * Orquestador del matching engine. La LÓGICA pura
 * (scoring, top-N, config) vive en `@booster-ai/matching-algorithm`. Acá
 * sólo hacemos las queries Drizzle y persistimos resultados.
 *
 * Slice B.5 — algoritmo simple sin geo precisa:
 *   1. Carga el viaje. Tiene que estar en 'esperando_match'.
 *   2. Encuentra empresas transportistas candidatas:
 *      a. Empresa con es_transportista=true, estado='activa'.
 *      b. Tiene una zona con codigo_region = origen.region_code y
 *         tipo_zona IN ('recogida','ambos') y es_activa=true.
 *      c. Tiene al menos un vehículo activo con capacidad_kg >= peso.
 *   3. Por cada candidato, elige el "mejor" vehículo (capacidad mínima
 *      que aún sirve) y calcula score con scoreCandidate().
 *   4. Top N por score (selectTopNCandidates).
 *   5. Inserta offers (estado=pendiente, expira_en=now+TTL).
 *   6. Cambia trip.estado a 'ofertas_enviadas' (o 'expirado' si 0 candidatos).
 *   7. Registra eventos_viaje: matching_iniciado + ofertas_enviadas.
 */

export interface MatchingResult {
  tripId: string;
  candidatesEvaluated: number;
  offersCreated: number;
  offers: OfferRow[];
}

/** «Todos los que cumplen» en «Elijo yo»: tope de invitaciones por carga. */
export const INVITADOS_TODOS_TOPE = 50;

export class TripRequestNotFoundError extends Error {
  constructor(public readonly tripId: string) {
    super(`Trip ${tripId} not found`);
    this.name = 'TripRequestNotFoundError';
  }
}

export class TripRequestNotMatchableError extends Error {
  constructor(
    public readonly tripId: string,
    public readonly status: string,
  ) {
    super(`Trip ${tripId} is in status ${status}, cannot run matching`);
    this.name = 'TripRequestNotMatchableError';
  }
}

export interface RunMatchingOptions {
  db: Db;
  logger: Logger;
  tripId: string;
  /**
   * Deps del dispatcher de notificaciones. Si se omiten, runMatching crea
   * las offers pero no dispara WhatsApp (útil en tests).
   */
  notify?: NotifyOfferDeps;
  /**
   * T10-21 — quién rankea a los candidatos: en proceso (default) o
   * apps/matching-engine según MATCHING_VIA_MICROSERVICE / MATCHING_SHADOW
   * (`services/matching-ranking.ts`).
   */
  ranking?: RankeadorMatching;
  /**
   * Qué elegibilidad decide las candidatas (spec matching-desde-la-carga
   * parte 2). Por defecto, `MATCHING_ELEGIBILIDAD_MODO`.
   */
  elegibilidad?: ModoElegibilidad;
}

export async function runMatching(opts: RunMatchingOptions): Promise<MatchingResult> {
  const { tripId } = opts;

  return await withBusinessSpan(
    {
      name: 'matching.run',
      attributes: {
        'booster.trip_id': tripId,
        'booster.matching.algorithm_version': appConfig.MATCHING_ALGORITHM_V2_ACTIVATED
          ? 'v2'
          : 'v1',
      },
    },
    async (span) => {
      const result = await runMatchingInner(opts);
      setResultAttributes(span, {
        'booster.matching.candidates_evaluated': result.candidatesEvaluated,
        'booster.matching.offers_created': result.offersCreated,
      });
      return result;
    },
  );
}

async function runMatchingInner(opts: RunMatchingOptions): Promise<MatchingResult> {
  const { db, logger, tripId, notify } = opts;
  const ranking = opts.ranking ?? rankeadorLocal;
  const modoElegibilidad = opts.elegibilidad ?? appConfig.MATCHING_ELEGIBILIDAD_MODO;
  // Solicitud y resultado del ranking, para la comparación en sombra
  // post-commit (null si el matching terminó sin candidatos).
  let rankeo: { solicitud: SolicitudRanking; resultado: ResultadoRanking } | null = null;

  return await db
    .transaction(async (tx) => {
      // 1. Cargar trip con FOR UPDATE (editar-anular-cargas §6.1): la fila
      // queda tomada hasta el CAS y el resto de la tx. Una edición (PUT)
      // concurrente espera, y si una ya la tenía tomada, el matching espera y
      // lee los datos nuevos — sin el lock leía la versión anterior y ofertaba
      // con el precio/peso/región viejos.
      // rls-allowlist: matching core scoped por tripId ya validado en la ruta (rls-viabilidad §3)
      const tripRows = await tx
        .select()
        .from(trips)
        .where(eq(trips.id, tripId))
        .for('update')
        .limit(1);
      const trip = tripRows[0];
      if (!trip) {
        throw new TripRequestNotFoundError(tripId);
      }
      // Legalidad de la transición: la decide la tabla del package
      // (ADR-061); el service solo orquesta. Equivale al check histórico
      // status==='esperando_match' (única transición hacia 'emparejando').
      if (!esEstadoViaje(trip.status) || !puedeTransicionar(trip.status, 'emparejando')) {
        throw new TripRequestNotMatchableError(tripId, trip.status);
      }
      if (!trip.originRegionCode) {
        throw new TripRequestNotMatchableError(tripId, 'missing_origin_region');
      }

      // Cambiar status a 'emparejando' — CAS por estado (spec SC-4,
      // residual del review #436): si un cancel concurrente ganó entre el
      // SELECT y este UPDATE, 0 filas → abortamos la tx (sin esto, el
      // matching era un tercer escritor capaz de resucitar un cancelado).
      // rls-allowlist: matching core, CAS de estado del trip scoped por tripId (rls-viabilidad §3)
      const aEmparejando = await tx
        .update(trips)
        .set({ status: 'emparejando', updatedAt: new Date() })
        .where(and(eq(trips.id, tripId), eq(trips.status, 'esperando_match')))
        .returning({ id: trips.id });
      if (!aEmparejando[0]) {
        throw new TripRequestNotMatchableError(tripId, 'status_changed_concurrently');
      }

      // Audit: matching empezó.
      await tx.insert(tripEvents).values({
        tripId: trip.id,
        eventType: 'matching_iniciado',
        payload: {
          origin_region: trip.originRegionCode,
          cargo_type: trip.cargoType,
          cargo_weight_kg: trip.cargoWeightKg,
        },
        source: 'sistema',
      });

      // ADR-095 §1, «Directa»: la carga se le ofrece solo al transportista
      // que el generador invitó. Si ya no puede recibirla, pasa a la forma
      // que el generador fijó y sigue por el matching de siempre.
      let forma: string = trip.formaAsignacion;
      let invitadosMaxDeLaCarga = trip.invitadosMax;
      let plazoDeLaCarga = trip.plazoEleccionHasta;
      if (forma === 'directa') {
        const directa = await invitarDirecta(tx, {
          viaje: trip,
          precioOfertaClp:
            precioOfertaTransportista({
              precioPublicadoClp: trip.proposedPriceClp,
              comisionPctAplicada: trip.comisionPctAplicada,
            }) ?? 0,
          ahora: new Date(),
        });
        if (directa.tipo === 'invitado') {
          // rls-allowlist: matching core, CAS de estado del trip scoped por tripId (rls-viabilidad §3)
          const aOfertas = await tx
            .update(trips)
            .set({ status: 'ofertas_enviadas', updatedAt: new Date() })
            .where(and(eq(trips.id, trip.id), eq(trips.status, 'emparejando')))
            .returning({ id: trips.id });
          if (!aOfertas[0]) {
            throw new TripRequestNotMatchableError(trip.id, 'status_changed_concurrently');
          }
          await tx.insert(tripEvents).values({
            tripId: trip.id,
            eventType: 'ofertas_enviadas',
            payload: {
              offer_ids: [directa.oferta.id],
              empresa_ids: [directa.oferta.empresaId],
              candidates_evaluated: 1,
              forma: 'directa',
            },
            source: 'sistema',
          });
          logger.info({ tripId }, 'matching: invitación directa creada');
          return { tripId, candidatesEvaluated: 1, offersCreated: 1, offers: [directa.oferta] };
        }
        forma = directa.vigente.forma;
        invitadosMaxDeLaCarga = directa.vigente.invitadosMax;
        plazoDeLaCarga = directa.vigente.plazoHasta;
      }

      // 2. Sub-query: empresas con zona pickup compatible.
      const candidateZones = await tx
        .select({ empresaId: zones.empresaId })
        .from(zones)
        .where(
          and(
            eq(zones.regionCode, trip.originRegionCode),
            inArray(zones.zoneType, ['recogida', 'ambos']),
            eq(zones.isActive, true),
          ),
        );
      const candidateEmpresaIds = [...new Set(candidateZones.map((z) => z.empresaId))];
      if (candidateEmpresaIds.length === 0) {
        logger.info({ tripId, reason: 'no_zones' }, 'matching produced 0 candidates');
        return await finalizeNoCandidates(tx, trip.id, 'no_carrier_in_origin_region');
      }

      const ahora = new Date();
      const desistieron = await empresasQueDesistieron(tx, trip.id);
      // «Directa»: quien rechazó la invitación tampoco recibe la misma carga
      // cuando pasa a la forma siguiente.
      const rechazo = await invitadoQueRechazo(tx, trip);
      if (rechazo && !desistieron.includes(rechazo)) {
        desistieron.push(rechazo);
      }

      // Filtrar empresas que efectivamente son transportistas activos.
      const candidateEmpresas = await tx
        .select()
        .from(empresas)
        .where(
          and(
            inArray(empresas.id, candidateEmpresaIds),
            eq(empresas.isTransportista, true),
            eq(empresas.status, 'activa'),
            // servicios-por-empresa: sin el servicio de ofertas de carga la
            // empresa no es candidata, aunque tenga zona y vehículo.
            eq(empresas.recibeOfertasCarga, true),
            // ADR-095 §4: una empresa suspendida por desistimientos tardíos no
            // recibe cargas de Booster Spot hasta que termine la suspensión.
            or(isNull(empresas.spotSuspendidaHasta), lte(empresas.spotSuspendidaHasta, ahora)),
            // Quien desistió de esta carga no vuelve a ser invitado a ella.
            ...(desistieron.length > 0 ? [notInArray(empresas.id, desistieron)] : []),
          ),
        );
      if (candidateEmpresas.length === 0) {
        logger.info({ tripId, reason: 'no_active_carriers' }, 'matching produced 0 candidates');
        return await finalizeNoCandidates(tx, trip.id, 'no_active_carriers');
      }

      // 3. Por cada candidato, elegir vehículo más ajustado y scorear.
      //    Si MATCHING_ALGORITHM_V2_ACTIVATED, hacemos lookups extras
      //    (trips activos, histórico 7d, ofertas 90d, tier) para llenar
      //    los inputs de `scoreCandidateV2`. Sino, usamos `scoreCandidate`
      //    v1 capacity-only.
      const cargoWeight = trip.cargoWeightKg ?? 0;
      const algorithmVersion: 'v1' | 'v2' = appConfig.MATCHING_ALGORITHM_V2_ACTIVATED ? 'v2' : 'v1';

      // Lookups v2 (sólo si flag está on). Una sola call batch para
      // todas las empresas — devuelve Map por empresaId con defaults
      // para las que no tienen historial.
      const v2Lookups = appConfig.MATCHING_ALGORITHM_V2_ACTIVATED
        ? await lookupCarriersForV2({
            db: tx,
            logger,
            empresaIds: candidateEmpresas.map((e) => e.id),
            originRegionCode: trip.originRegionCode,
          })
        : null;
      const v2Weights = appConfig.MATCHING_ALGORITHM_V2_ACTIVATED
        ? resolveMatchingV2Weights(logger)
        : null;

      const candidatosV1: VehicleCandidate[] = [];
      const candidatosV2: CarrierCandidateV2[] = [];

      // Vehículos aptos de TODAS las empresas candidatas en una sola query
      // (evita N+1: antes era 1 SELECT por empresa en el loop). El orden
      // (capacityKg, id) hace el best-fit determinista ante empates de
      // capacidad — requerimiento de auditabilidad del matching
      // (skill empty-leg-matching §7). Se agrupa quedándose con el primero
      // por empresa = menor capacidad apta (best-fit), desempate estable por id.
      const aptVehicles = await tx
        .select()
        .from(vehicles)
        .where(
          and(
            inArray(
              vehicles.empresaId,
              candidateEmpresas.map((e) => e.id),
            ),
            eq(vehicles.vehicleStatus, 'activo'),
            gte(vehicles.capacityKg, cargoWeight),
          ),
        )
        .orderBy(vehicles.capacityKg, vehicles.id);
      const bestVehicleByEmpresa = new Map<string, (typeof aptVehicles)[number]>();
      for (const veh of aptVehicles) {
        if (!bestVehicleByEmpresa.has(veh.empresaId)) {
          bestVehicleByEmpresa.set(veh.empresaId, veh);
        }
      }

      // Candidatas del matching vigente: una por empresa con vehículo apto.
      const candidatasVigente: CandidataPorFlota[] = candidateEmpresas.flatMap((emp) => {
        const veh = bestVehicleByEmpresa.get(emp.id);
        return veh
          ? [{ empresaId: emp.id, vehicleId: veh.id, vehicleCapacityKg: veh.capacityKg }]
          : [];
      });

      // Elegibilidad por carga (ADR-090): en sombra se compara y no decide;
      // activa, decide. En modo `vigente` no corre.
      const candidatasPorCarga = await elegibilidadPorCarga(tx, {
        modo: modoElegibilidad,
        logger,
        trip,
        empresaIds: candidateEmpresas.map((e) => e.id),
        candidatasVigente,
      });
      const candidatas =
        modoElegibilidad === 'activa' && candidatasPorCarga
          ? candidatasPorCarga
          : candidatasVigente;

      for (const { empresaId, vehicleId, vehicleCapacityKg } of candidatas) {
        if (algorithmVersion === 'v2' && v2Lookups) {
          const lookup = v2Lookups.get(empresaId);
          if (!lookup) {
            // No debería pasar (Map debe tener entry por empresaId).
            // Defensa: skip.
            continue;
          }
          candidatosV2.push(buildCandidateV2({ empresaId, vehicleId, vehicleCapacityKg, lookup }));
        } else {
          candidatosV1.push({ empresaId, vehicleId, vehicleCapacityKg });
        }
      }

      const candidatesCount = candidatosV1.length + candidatosV2.length;
      if (candidatesCount === 0) {
        logger.info(
          { tripId, reason: 'no_vehicle_with_capacity', algorithmVersion },
          'matching produced 0 candidates',
        );
        return await finalizeNoCandidates(tx, trip.id, 'no_vehicle_with_capacity');
      }

      // ADR-095: en «Elijo yo» y «Pido ofertas» el generador decide a cuántos se invita (NULL =
      // todos los que cumplen) y la invitación dura lo que el plazo para elegir.
      const eligeGenerador = eligeElGenerador(forma);
      const maxOfertas = eligeGenerador
        ? (invitadosMaxDeLaCarga ?? INVITADOS_TODOS_TOPE)
        : MATCHING_CONFIG.MAX_OFFERS_PER_REQUEST;

      // 4. Ranking (scoring + top-N): en proceso o en matching-engine (T10-21).
      const solicitud: SolicitudRanking =
        algorithmVersion === 'v2' && v2Weights
          ? {
              algoritmo: 'v2',
              cargoWeightKg: cargoWeight,
              originRegionCode: trip.originRegionCode,
              maxOfertas,
              pesos: v2Weights,
              candidatos: candidatosV2,
            }
          : {
              algoritmo: 'v1',
              cargoWeightKg: cargoWeight,
              maxOfertas,
              candidatos: candidatosV1,
            };
      const resultado = await ranking.rankear(solicitud);
      rankeo = { solicitud, resultado };

      const expiresAt =
        eligeGenerador && plazoDeLaCarga
          ? plazoDeLaCarga
          : new Date(Date.now() + MATCHING_CONFIG.OFFER_TTL_MINUTES * 60_000);
      // ADR-094, frente 3: la oferta lleva lo que recibe el transportista
      // (precio del viaje menos la comisión congelada), nunca el precio del
      // viaje. Sin tasa congelada, el precio publicado pasa sin cambio.
      // ADR-095 §3, «Pido ofertas»: la invitación nace sin precio; lo pone el
      // transportista al postular.
      const proposedPrice =
        forma === 'pido_ofertas'
          ? null
          : (precioOfertaTransportista({
              precioPublicadoClp: trip.proposedPriceClp,
              comisionPctAplicada: trip.comisionPctAplicada,
            }) ?? 0);
      // ADR-095 §4: cada desistimiento tardío baja la posición de la empresa
      // en el orden que ve el generador. No cambia a quién se invita.
      const puntos = await puntosDeDesistimiento(
        tx,
        resultado.top.map((c) => c.empresaId),
        ahora,
      );
      const offerRowsToInsert = resultado.top.map((c) => ({
        tripId: trip.id,
        empresaId: c.empresaId,
        suggestedVehicleId: c.vehicleId,
        score: puntajeConDesistimientos(c.scoreInt, puntos.get(c.empresaId) ?? 0),
        status: 'pendiente' as const,
        proposedPriceClp: proposedPrice,
        expiresAt,
        // El generador lo ve al elegir (ADR-095, decisión 4). Solo v2 lo sabe.
        retornoConCarga:
          'backhaulSignal' in c && typeof c.backhaulSignal === 'string'
            ? c.backhaulSignal !== 'no_signal'
            : null,
      }));

      // 5. Crear offers.
      const created = await tx.insert(offers).values(offerRowsToInsert).returning();

      // Log estructurado del v2 score breakdown para observabilidad.
      // Permite reconstruir por qué cada carrier recibió oferta —
      // requerimiento de ADR-033 §10 (métricas observables).
      if (resultado.algoritmo === 'v2' && resultado.top.length > 0) {
        logger.info(
          {
            tripId,
            algorithmVersion,
            weights: v2Weights,
            candidates_scored: resultado.top.map((c) => ({
              empresaId: c.empresaId,
              vehicleId: c.vehicleId,
              score: c.score,
              components: c.components,
              backhaul_signal: c.backhaulSignal,
            })),
          },
          'matching v2: score breakdown',
        );
      }

      // 6. Cambiar trip a ofertas_enviadas — CAS por estado (SC-4). Si el
      // estado ya no es 'emparejando' (cancel concurrente), la tx aborta
      // y las offers insertadas arriba se revierten con ella.
      const aOfertas = await tx
        .update(trips)
        .set({ status: 'ofertas_enviadas', updatedAt: new Date() })
        .where(and(eq(trips.id, trip.id), eq(trips.status, 'emparejando')))
        .returning({ id: trips.id });
      if (!aOfertas[0]) {
        throw new TripRequestNotMatchableError(trip.id, 'status_changed_concurrently');
      }

      // 7. Audit: ofertas enviadas.
      await tx.insert(tripEvents).values({
        tripId: trip.id,
        eventType: 'ofertas_enviadas',
        payload: {
          offer_ids: created.map((o) => o.id),
          empresa_ids: created.map((o) => o.empresaId),
          candidates_evaluated: candidatesCount,
          algorithm_version: algorithmVersion,
        },
        source: 'sistema',
      });

      logger.info(
        {
          tripId,
          candidatesEvaluated: candidatesCount,
          offersCreated: created.length,
          algorithmVersion,
        },
        'matching complete',
      );

      return {
        tripId,
        candidatesEvaluated: candidatesCount,
        offersCreated: created.length,
        offers: created,
      };
    })
    .then(async (result) => {
      // Sombra (T10-21): comparación contra matching-engine tras el commit,
      // fire-and-forget; no agrega latencia al usuario.
      if (rankeo) {
        ranking.trasCommit(rankeo.solicitud, rankeo.resultado);
      }
      // Fire-and-forget de las notificaciones — DESPUÉS de cerrar la
      // transacción para no inflar su latencia.
      if (notify && result.offers.length > 0) {
        const settled = await Promise.allSettled(
          result.offers.map((offer) => notifyOfferToCarrier(notify, { offerId: offer.id })),
        );
        const failed = settled.filter((s) => s.status === 'rejected');
        if (failed.length > 0) {
          logger.error(
            {
              tripId,
              offersCreated: result.offers.length,
              notificationsFailed: failed.length,
              errors: failed
                .map((f) => (f.status === 'rejected' ? String(f.reason) : null))
                .filter(Boolean),
            },
            'matching: una o más notificaciones fallaron (offers ya en DB)',
          );
        }
      }
      return result;
    });
}

/** +1 por matching con la elegibilidad por carga calculada; labels `modo` y `resultado`. */
const comparacionesElegibilidad = getBusinessCounter('matching_elegibilidad_comparaciones_total');

/**
 * Calcula las candidatas por carga, las compara con las vigentes y deja la
 * diferencia en el log y en la métrica. Devuelve `null` cuando no corresponde
 * usarlas: en modo `vigente`, o en `sombra` si el cálculo falló (la sombra
 * nunca frena al matching que decide). En `activa` un fallo se propaga.
 */
async function elegibilidadPorCarga(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  opts: {
    modo: ModoElegibilidad;
    logger: Logger;
    trip: { id: string } & Parameters<typeof cargarCandidatasPorCarga>[1]['trip'];
    empresaIds: readonly string[];
    candidatasVigente: readonly CandidataPorFlota[];
  },
): Promise<CandidataPorFlota[] | null> {
  const { modo, logger, trip, empresaIds, candidatasVigente } = opts;
  if (modo === 'vigente') {
    return null;
  }
  try {
    const porCarga = await cargarCandidatasPorCarga(tx, { trip, empresaIds });
    const comparacion = compararCandidatas(candidatasVigente, porCarga);
    comparacionesElegibilidad.add(1, {
      modo,
      resultado: comparacion.coinciden ? 'coincide' : 'difiere',
    });
    logger.info(
      {
        tripId: trip.id,
        modo,
        cargoType: trip.cargoType,
        cargoWeightKg: trip.cargoWeightKg,
        cargoVolumeM3: trip.cargoVolumeM3,
        candidatasVigente: candidatasVigente.length,
        candidatasPorCarga: porCarga.length,
        ...comparacion,
      },
      'matching: elegibilidad por carga',
    );
    return porCarga;
  } catch (err) {
    if (modo === 'activa') {
      throw err;
    }
    logger.error(
      { tripId: trip.id, modo, err },
      'matching: falló la elegibilidad por carga en sombra',
    );
    return null;
  }
}

/**
 * Helper: cuando matching no encuentra candidatos, marcar el trip como
 * `expirado` y registrar el evento.
 */
async function finalizeNoCandidates(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  tripId: string,
  reason: NoCandidatesReason,
): Promise<MatchingResult> {
  // CAS por estado (SC-4): mismo racional que las otras transiciones del
  // matching — si el shipper canceló mientras evaluábamos candidatos, el
  // terminal correcto es 'cancelado', no 'expirado'.
  // rls-allowlist: matching core, CAS de estado del trip scoped por tripId (rls-viabilidad §3)
  const aExpirado = await tx
    .update(trips)
    .set({ status: 'expirado', updatedAt: new Date() })
    .where(and(eq(trips.id, tripId), eq(trips.status, 'emparejando')))
    .returning({ id: trips.id });
  if (!aExpirado[0]) {
    throw new TripRequestNotMatchableError(tripId, 'status_changed_concurrently');
  }
  await tx.insert(tripEvents).values({
    tripId,
    eventType: 'oferta_expirada',
    payload: { reason, candidates_evaluated: 0 },
    source: 'sistema',
  });
  return { tripId, candidatesEvaluated: 0, offersCreated: 0, offers: [] };
}
