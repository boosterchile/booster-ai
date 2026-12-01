/**
 * Confirmar entrega de un viaje. Servicio centralizado que dos endpoints
 * consumen:
 *
 *   - SHIPPER (canónico, default UX):
 *       PATCH /trip-requests-v2/:id/confirmar-recepcion
 *       El generador de carga marca "carga recibida" cuando confirma que
 *       llegó. Es el flujo recomendado y el que la UI promueve.
 *
 *   - CARRIER (fallback POD):
 *       PATCH /carrier/assignments/:id/confirmar-entrega
 *       El transportista marca "entrega completada" si el shipper no
 *       responde en tiempo razonable. Sirve como Proof of Delivery.
 *
 * Primer click gana. El servicio es idempotente: si el trip ya está
 * 'entregado', devuelve `alreadyDelivered=true` con el estado actual sin
 * re-disparar nada.
 *
 * Effects (transaccional):
 *   1. UPDATE trips SET status='entregado'
 *   2. UPDATE assignments SET status='entregado', delivered_at=now()
 *      WHERE trip_id = :id
 *   3. INSERT trip_events (entrega_confirmada) con source + actor
 *
 * Post-commit (fire-and-forget):
 *   - emitirCertificadoViaje() — genera el PDF firmado y lo sube a GCS.
 *     Si falla, queda como "pendiente" y un cron / job manual lo retoma
 *     después. NO bloquea la response al cliente.
 */

import type { Logger } from '@booster-ai/logger';
import { esConfirmableEntrega, esEstadoViaje } from '@booster-ai/trip-state-machine';
import { and, eq, inArray } from 'drizzle-orm';
// `appConfig` (no `config`) para no chocar con el `config` de cert que
// recibe la función como opt parameter (`opts.config: Partial<EmitirCertificadoConfig>`).
import { config as appConfig } from '../config.js';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import {
  assignments,
  transportDocuments,
  tripChangeRequests,
  tripEvents,
  trips,
} from '../db/schema.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { actualizarFactorMatchingViaje } from './actualizar-factor-matching.js';
import { recalcularNivelPostEntrega } from './calcular-metricas-viaje.js';
import { calcularScoreConduccionViaje } from './calcular-score-conduccion-viaje.js';
import { cerrarRutaYCertificar } from './cerrar-huella-de-ruta.js';
import {
  type EmitirCertificadoConfig,
  emitirCertificadoViaje,
} from './emitir-certificado-viaje.js';
import { generarCoachingViaje } from './generar-coaching-viaje.js';
import { liquidarTrip } from './liquidar-trip.js';
import {
  type DocumentoParaCierre,
  type FlagsCierreDocumental,
  puedeCerrarConDocumentos,
} from './puede-cerrar-con-documentos.js';
import {
  type EvidenciaResuelta,
  type PosicionDelCliente,
  resolverEvidenciaEntrega,
} from './resolver-evidencia-entrega.js';
import { rutaCompartidaDelViaje } from './ruta-compartida.js';
import { sincronizarRutaDeAsignacion } from './sincronizar-ruta-de-asignacion.js';

// El guard de estados confirmables vive en @booster-ai/trip-state-machine
// (esConfirmableEntrega: asignado|en_proceso — ADR-061). 'entregado' es
// idempotente (alreadyDelivered=true); cancelado/expirado rechazan.

export type ConfirmarEntregaSource = 'shipper' | 'carrier';

export type ConfirmarEntregaResult =
  | {
      ok: true;
      alreadyDelivered: false;
      deliveredAt: Date;
      /** `viajes.estado` bajo el lock, antes del UPDATE a `entregado`. */
      estadoPrevio: string;
    }
  | { ok: true; alreadyDelivered: true; deliveredAt: Date }
  | {
      ok: false;
      code:
        | 'trip_not_found'
        | 'no_assignment'
        | 'forbidden_owner_mismatch'
        | 'invalid_status'
        | 'documento_requerido';
      currentStatus?: string;
    }
  /** editar-anular-cargas §6.13: entrega directa con un cambio sin responder. */
  | { ok: false; code: 'cambio_pendiente'; solicitudId: string };

/**
 * Política de cierre flexible documental (ADR-070, frente F4-4a). Inyectada
 * por el wire desde las env vars (`booleanFlag`) para mantener el guard
 * testeable. Si no se provee, el cierre NO aplica precondición documental
 * (backward-compat: equivalente a `requireDocumentToClose=false`).
 */
export interface DocumentClosePolicy extends FlagsCierreDocumental {}

/**
 * Métrica norte (`.specs/viajes-entregados-total`): +1 por cada primera
 * transición a `entregado` hecha por este servicio. Labels `confirmed_via`
 * (`shipper`|`carrier`) y `estado_previo` (`asignado`|`en_proceso`).
 * No cuenta idempotencia, rechazos ni parches fuera de este write-path.
 */
const viajesEntregadosCounter = getBusinessCounter('viajes_entregados_total');

/**
 * viaje-por-fases §3.1: +1 por entrega nueva, con el estado de su evidencia de
 * posición (`en_destino` | `lejos` | `sin_posicion` | `sin_destino`).
 */
const entregasPorEvidenciaCounter = getBusinessCounter('entregas_evidencia_posicion_total');

export async function confirmarEntregaViaje(opts: {
  db: Db;
  logger: Logger;
  tripId: string;
  source: ConfirmarEntregaSource;
  actor: {
    /** UUID de la empresa que dispara la acción (shipper o carrier). */
    empresaId: string;
    userId: string;
  };
  config: Partial<EmitirCertificadoConfig>;
  /**
   * Política de cierre flexible documental (ADR-070, F4-4a). Si se provee y
   * `requireDocumentToClose=true`, la orden requiere ≥1 documento subido para
   * cerrar (según fecha de corte). Ausente → sin precondición documental.
   */
  documentClosePolicy?: DocumentClosePolicy;
  /**
   * viaje-por-fases §3.1 — posición que el teléfono del conductor manda al
   * confirmar. Respaldo de la que el servidor ya tiene; nunca la reemplaza.
   */
  posicionCliente?: PosicionDelCliente | null;
  /** Quién recibió la carga, si el conductor lo anotó. */
  receptorNombre?: string | null;
}): Promise<ConfirmarEntregaResult> {
  const { db, logger, tripId, source, actor, config, documentClosePolicy } = opts;

  // Evidencia de posición (viaje-por-fases §3.1). Se lee antes de la
  // transacción: la posición en vivo deja de responder con el viaje ya
  // entregado. Si la lectura falla, la entrega sigue y queda declarada sin
  // posición; el error va al log.
  let evidencia: EvidenciaResuelta['evidencia'];
  try {
    evidencia = (
      await resolverEvidenciaEntrega({
        db,
        tripId,
        posicionCliente: opts.posicionCliente ?? null,
      })
    ).evidencia;
  } catch (err) {
    logger.error({ err, tripId }, 'no se pudo leer la posición para la evidencia de entrega');
    evidencia = { estado: 'sin_posicion', distanciaM: null, posicion: null, fuente: null };
  }
  const receptorNombre = opts.receptorNombre?.trim() || null;

  // Tx de escritura — todo o nada para mantener consistencia.
  const txResult = await db.transaction(async (tx) => {
    // (1) Validar trip existe + permiso del actor.
    const tripRows = await tx
      .select({
        id: trips.id,
        status: trips.status,
        createdAt: trips.createdAt,
        generadorCargaEmpresaId: trips.generadorCargaEmpresaId,
      })
      .from(trips)
      .where(eq(trips.id, tripId))
      .limit(1)
      // Review 2026-06-11: serializa contra la confirmación concurrente
      // shipper+carrier — sin el lock ambas pasaban el guard JS y los
      // side-effects del bloque (7+) corrían DOS veces (doble liquidación,
      // doble certificado). Mismo patrón que offer-actions/cancel (#436).
      .for('update');
    const trip = tripRows[0];
    if (!trip) {
      return { ok: false as const, code: 'trip_not_found' as const };
    }

    // (2) Cargar assignment (puede no existir si el trip nunca fue asignado).
    const assignmentRows = await tx
      .select({
        id: assignments.id,
        empresaId: assignments.empresaId,
        deliveredAt: assignments.deliveredAt,
      })
      .from(assignments)
      .where(asignacionDelViaje(tripId))
      .limit(1);
    const assignment = assignmentRows[0];

    // (3) Permiso: shipper debe ser owner del trip; carrier debe ser
    // owner del assignment.
    if (source === 'shipper' && trip.generadorCargaEmpresaId !== actor.empresaId) {
      return {
        ok: false as const,
        code: 'forbidden_owner_mismatch' as const,
      };
    }
    if (source === 'carrier') {
      if (!assignment) {
        return { ok: false as const, code: 'no_assignment' as const };
      }
      if (assignment.empresaId !== actor.empresaId) {
        return {
          ok: false as const,
          code: 'forbidden_owner_mismatch' as const,
        };
      }
    }

    // (4) Idempotente: si ya entregado, devolver el deliveredAt actual.
    if (trip.status === 'entregado') {
      const deliveredAt = assignment?.deliveredAt ?? new Date();
      return {
        ok: true as const,
        alreadyDelivered: true as const,
        deliveredAt,
      };
    }

    // (5) Validar transición — la tabla del package decide (ADR-061).
    if (!esEstadoViaje(trip.status) || !esConfirmableEntrega(trip.status)) {
      return {
        ok: false as const,
        code: 'invalid_status' as const,
        currentStatus: trip.status,
      };
    }

    // (6) Para confirmar entrega DEBE haber assignment — si no, ¿quién
    // entregó? Esto cubre el edge case status='asignado' pero
    // assignment row borrado por algún proceso externo.
    if (!assignment) {
      return { ok: false as const, code: 'no_assignment' as const };
    }

    // (6.2) Entrega directa desde `asignado` con un cambio de carga sin
    // responder: se bloquea igual que la recogida (editar-anular-cargas §6.13).
    if (trip.status === 'asignado') {
      // rls-allowlist: solicitud del viaje bloqueado y validado arriba contra el actor.
      const [pendiente] = await tx
        .select({ id: tripChangeRequests.id })
        .from(tripChangeRequests)
        .where(
          and(eq(tripChangeRequests.tripId, tripId), eq(tripChangeRequests.status, 'pendiente')),
        )
        .limit(1);
      if (pendiente) {
        return { ok: false as const, code: 'cambio_pendiente' as const, solicitudId: pendiente.id };
      }
    }

    // (6.5) Cierre flexible documental (ADR-070, F4-4a). Precondición de
    // negocio (NO toca la tabla de transiciones): si el flag está ON y la
    // orden fue creada en/después de la fecha de corte, exige ≥1 documento
    // subido. La semántica vive en la función pura `puedeCerrarConDocumentos`.
    // Las órdenes legacy (creadas antes del corte) quedan exentas.
    if (documentClosePolicy?.requireDocumentToClose) {
      // rls-allowlist: entrega bilateral, documentos scoped por tripId (viaje_id) ya validado (rls-viabilidad §2)
      const docRows = await tx
        .select({ extractionStatus: transportDocuments.extractionStatus })
        .from(transportDocuments)
        .where(eq(transportDocuments.viajeId, tripId));
      const documentos: DocumentoParaCierre[] = docRows.map((r) => ({
        extractionStatus: r.extractionStatus,
      }));
      const decision = puedeCerrarConDocumentos({
        flags: documentClosePolicy,
        tripCreatedAt: trip.createdAt,
        documentos,
      });
      if (!decision.puedeCerrar) {
        logger.info(
          { tripId, razon: decision.razon, docs: documentos.length },
          'cierre rechazado por precondición documental (F4)',
        );
        return { ok: false as const, code: 'documento_requerido' as const };
      }
    }

    // (7) UPDATEs en el orden esperado por el lifecycle.
    const now = new Date();
    // CAS por estado: el invariante queda en el SQL (defensa si alguien
    // quita el FOR UPDATE) — mismo patrón que offer-actions.
    // rls-allowlist: viaje bloqueado (FOR UPDATE) y validado arriba contra el actor (generador o transportista).
    const aEntregado = await tx
      .update(trips)
      .set({ status: 'entregado' })
      .where(and(eq(trips.id, tripId), inArray(trips.status, ['asignado', 'en_proceso'])))
      .returning({ id: trips.id });
    if (!aEntregado[0]) {
      return { ok: false as const, code: 'invalid_status' as const, currentStatus: trip.status };
    }
    await tx
      .update(assignments)
      .set({
        status: 'entregado',
        deliveredAt: now,
        deliveryPositionStatus: evidencia.estado,
        deliveryDistanceM: evidencia.distanciaM,
        deliveryLatitude: evidencia.posicion ? evidencia.posicion.lat.toFixed(7) : null,
        deliveryLongitude: evidencia.posicion ? evidencia.posicion.lng.toFixed(7) : null,
        deliveryPositionSource: evidencia.fuente,
        deliveryReceiverName: receptorNombre,
      })
      .where(and(eq(assignments.id, assignment.id), asignacionDelViaje(tripId)));

    // (8) Audit event — quién/cómo confirmó.
    // El enum tripEventSourceEnum acepta 'web' | 'whatsapp' | 'api' | 'sistema'.
    // Tanto shipper como carrier confirman desde la PWA, así que origin = 'web'.
    // El detalle del actor (shipper/carrier) queda atribuido en payload.confirmed_via.
    await tx.insert(tripEvents).values({
      tripId,
      eventType: 'entrega_confirmada',
      source: 'web',
      payload: {
        actor_empresa_id: actor.empresaId,
        actor_user_id: actor.userId,
        confirmed_at: now.toISOString(),
        confirmed_via: source,
        assignment_id: assignment.id,
        evidencia_posicion: {
          estado: evidencia.estado,
          distancia_m: evidencia.distanciaM,
          fuente: evidencia.fuente,
        },
      },
    });

    // La ruta sigue a la asignación (ADR-088): se cierra con sus dos paradas
    // resueltas.
    await sincronizarRutaDeAsignacion(tx, {
      asignacionId: assignment.id,
      origen: 'entrega_confirmada',
      userId: actor.userId,
      logger,
    });

    return {
      ok: true as const,
      alreadyDelivered: false as const,
      deliveredAt: now,
      estadoPrevio: trip.status,
    };
  });

  // Post-commit: si recién marcamos entregado (no idempotente), disparar
  // emisión de certificado fire-and-forget. Si ya estaba entregado, NO
  // re-disparamos (el cert ya debería existir; si no, un job de backfill
  // lo retoma).
  if (txResult.ok && !txResult.alreadyDelivered) {
    viajesEntregadosCounter.add(1, {
      confirmed_via: source,
      estado_previo: txResult.estadoPrevio,
    });
    entregasPorEvidenciaCounter.add(1, { estado: evidencia.estado, confirmed_via: source });
    // ADR-028 §5 — re-derivar nivel de certificación con telemetría real
    // ANTES de emitir el cert. Esto convierte un trip que se persistió
    // como secundario_modeled (al asignar) en primario_verificable o
    // sigue como secundario con incertidumbre menor, según la cobertura
    // GPS efectiva del viaje. Si falla, loggeamos pero seguimos con la
    // emisión del cert con los valores estimados (no bloqueamos al
    // cliente).
    //
    // Una carga que viaja con otras no se mide por separado: su huella sale
    // de la ruta completa cuando esta se cierra (ADR-089, huella-consolidada
    // §3.9). Aquí solo se averigua si es el caso.
    let compartida: Awaited<ReturnType<typeof rutaCompartidaDelViaje>> = null;
    try {
      compartida = await rutaCompartidaDelViaje(db, tripId);
    } catch (err) {
      logger.error({ err, tripId }, 'no se pudo leer la ruta del viaje — se trata como viaje solo');
    }
    if (!compartida) {
      try {
        await recalcularNivelPostEntrega({
          db,
          logger,
          tripId,
          // F0-0 paso 1: Routes rellena los huecos de la traza para reconstruir la
          // distancia real. Sin projectId, un trip con huecos abortaría a estimación.
          routesProjectId: appConfig.GOOGLE_CLOUD_PROJECT,
        });
      } catch (err) {
        logger.error(
          { err, tripId },
          'recalcularNivelPostEntrega fallo — emitiendo cert con valores estimados',
        );
      }
    }

    // ADR-021 §6.4 — recalcular factor_matching_aplicado post-entrega
    // con heurística geo del próximo trip del vehículo. Fire-and-forget:
    // si falla, el cert sale con los valores estimados (factorMatching=0
    // conservador) — no bloquea la emisión.
    try {
      await actualizarFactorMatchingViaje({ db, logger, tripId });
    } catch (err) {
      logger.error(
        { err, tripId },
        'actualizarFactorMatchingViaje fallo — cert sale con factorMatching=0',
      );
    }

    // Phase 2 PR-I4 — calcular behavior score post-entrega. Depende de
    // que la metricas_viaje row exista (creada en calcularMetricasEstimadas
    // al asignar) — el UPDATE de score se hace sobre la row existente.
    // Si falla, log + sigue: el score es información complementaria, no
    // bloquea el cert.
    try {
      await calcularScoreConduccionViaje({ db, logger, tripId });
    } catch (err) {
      logger.error(
        { err, tripId },
        'calcularScoreConduccionViaje fallo — sin score persistido para este trip',
      );
    }

    // Phase 3 PR-J2 — generar coaching IA después del score. Depende
    // de que el behaviorScore + breakdown estén persistidos. Si falla,
    // log + sigue: el coaching es información complementaria; el
    // dashboard lo muestra como "no disponible" sin error visible.
    try {
      await generarCoachingViaje({
        db,
        logger,
        tripId,
        geminiProjectId: appConfig.GOOGLE_CLOUD_PROJECT,
      });
    } catch (err) {
      logger.error(
        { err, tripId },
        'generarCoachingViaje fallo — sin coaching persistido para este trip',
      );
    }

    // Liquidación post-entrega (ADR-031 §5; v3 según ADR-079 §6). Fire-and-forget:
    // si falla, log error pero NO revierte el deliveredAt. El job futuro
    // de "reconciliar liquidaciones pendientes" puede tomar trips
    // entregados sin liquidación. Idempotente vía UNIQUE en asignacion_id.
    // rls-allowlist: entrega bilateral, assignment scoped por tripId ya validado (rls-viabilidad §2)
    const asgForLiq = await db
      .select({ id: assignments.id })
      .from(assignments)
      .where(asignacionDelViaje(tripId))
      .limit(1);
    const assignmentIdForLiq = asgForLiq[0]?.id;
    if (assignmentIdForLiq) {
      liquidarTrip({
        db,
        logger,
        assignmentId: assignmentIdForLiq,
        pricingV2Activated: appConfig.PRICING_V2_ACTIVATED,
        // ADR-079 §6: viajes publicados con tasa congelada se liquidan v3.
        pricingV3Activated: appConfig.PRICING_V3_ACTIVATED,
        // ADR-080 §5: con el flag, la liquidación v3 queda en mandato de cobro.
        mandatoCobroActivated: appConfig.MANDATO_COBRO_ACTIVATED,
      })
        .then((res) => {
          if (res.status === 'liquidacion_creada' || res.status === 'ya_liquidada') {
            logger.info(
              {
                tripId,
                assignmentId: assignmentIdForLiq,
                status: res.status,
                liquidacionId: res.liquidacionId,
              },
              'liquidación post-entrega',
            );
          } else {
            logger.debug({ tripId, status: res.status }, 'liquidación post-entrega skipped');
          }
        })
        .catch((err) => {
          logger.error(
            { err, tripId, assignmentId: assignmentIdForLiq },
            'liquidarTrip falló — revisar manualmente o esperar job de reconciliación',
          );
        });
    }

    if (compartida) {
      if (compartida.cerrada) {
        // Era la última parada: la ruta se mide entera, se reparte y cada
        // carga entregada recibe su certificado.
        try {
          await cerrarRutaYCertificar({
            db,
            logger,
            rutaId: compartida.rutaId,
            config,
            routesProjectId: appConfig.GOOGLE_CLOUD_PROJECT,
          });
        } catch (err) {
          logger.error(
            { err, tripId, rutaId: compartida.rutaId },
            'el cierre de la ruta compartida falló — certificados pendientes para el relleno',
          );
        }
      } else {
        logger.info(
          { tripId, rutaId: compartida.rutaId },
          'carga entregada en una ruta abierta: su certificado sale al cerrar la ruta',
        );
      }
    } else {
      emitirCertificadoViaje({ db, logger, tripId, config })
        .then((res) => {
          if (res.skipped) {
            logger.warn(
              { tripId, reason: res.reason },
              'emitirCertificadoViaje skipped tras entrega',
            );
          } else {
            logger.info(
              {
                tripId,
                pdfSha256: res.pdfSha256,
                kmsKeyVersion: res.kmsKeyVersion,
              },
              'certificado emitido tras entrega',
            );
          }
        })
        .catch((err) => {
          // Defensa-en-profundidad: emitirCertificadoViaje no debería
          // throwear (es defensivo), pero si lo hace por algún path no
          // cubierto, no queremos crashear el process. Lo loggeamos y
          // dejamos que el job de backfill lo retome.
          logger.error(
            { err, tripId },
            'emitirCertificadoViaje throwed inesperadamente — pendiente para backfill',
          );
        });
    }
  }

  return txResult;
}
