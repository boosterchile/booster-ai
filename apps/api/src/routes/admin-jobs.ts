import { analizarCombustibleFlota, depsAnalisisDb } from '../services/analisis-combustible.js';
import {
  type EcoRoutingDeps,
  barrerEcoRoutingTeltonika,
} from '../services/eco-routing-tiempo-real.js';
import { acumularHorasMotor } from '../services/lecturas-mantencion.js';
/**
 * Endpoints internos disparados por Cloud Scheduler (P3.d y futuros).
 *
 * Auth: OIDC token con `email` claim == INTERNAL_CRON_CALLER_SA. El
 * middleware se aplica externamente en server.ts (mismo
 * createAuthMiddleware que usamos para el bot, distinta env var).
 *
 * Endpoints disponibles:
 *   - POST /chat-whatsapp-fallback — tick del cron de fallback WhatsApp
 *     para mensajes de chat no leídos > 5 min.
 *
 * Convenciones:
 *   - Devolver 200 con body resumen (counts) cuando todo OK, incluso si
 *     no había trabajo (Cloud Scheduler considera 200 como success y no
 *     reintenta).
 *   - Devolver 503 si la feature no está configurada (no es un error
 *     ejecutar el cron sin Twilio; logueamos warn y retornamos
 *     skipped:true).
 *   - 5xx solo si hay un crash inesperado.
 */

import type { Logger } from '@booster-ai/logger';
import type { WhatsAppContentSender } from '@booster-ai/whatsapp-client';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type pg from 'pg';
import { config as appConfig } from '../config.js';
import type { Db } from '../db/client.js';
import {
  DEFAULT_MAX_DELETES_PER_RUN,
  type PoolLike,
  fetchReaperFacts,
  reapInertIdpAccounts,
} from '../jobs/reap-inert-idp-accounts.js';
import {
  DEFAULT_ORPHAN_MAX_DELETES_PER_RUN,
  type PoolLike as OrphanPoolLike,
  listOnboardingOrphans,
  markOnboardingOrphanReaped,
  reapOrphanOnboardingFirebaseUsers,
} from '../jobs/reap-orphan-onboarding-firebase.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { cerrarInvitacionesDirectas } from '../services/asignacion-directa.js';
import { cerrarCargasSinTransportista } from '../services/cerrar-cargas-sin-transportista.js';
import { procesarMensajesNoLeidos } from '../services/chat-whatsapp-fallback.js';
import { cobrarMembershipsMensual } from '../services/cobrar-memberships-mensual.js';
import { cobrarSuscripcionesUf } from '../services/cobrar-suscripciones-uf.js';
import { leerConfiguracionPublicada } from '../services/configuracion-comercial.js';
import { cerrarPlazosDeEleccion } from '../services/eleccion-transportista.js';
import { conciliarMandatoCobro } from '../services/mandato-cobro/eventos-pago.js';
import { runMatching } from '../services/matching.js';
import {
  type MembershipPaymentGateway,
  noopMembershipPaymentGateway,
} from '../services/membership-payment-gateway.js';
import { type CargadorBigQuery, exportarObservatorio } from '../services/observatorio/bigquery.js';
import { leerViajesEntregados } from '../services/observatorio/viajes-entregados.js';
import { procesarCobranzaCobraHoy } from '../services/procesar-cobranza-cobra-hoy.js';
import { purgarPosicionesMovil } from '../services/purgar-posiciones-movil.js';
import { DEFAULT_REAPER_GRACE_DAYS } from '../services/reaper-predicate.js';
import {
  type PublicarDocumentoSubido,
  reconciliarDocumentosPendientes,
} from '../services/reconciliar-documentos-pendientes.js';
import { recordarSolicitudesCambio } from '../services/recordar-solicitudes-cambio.js';
import { recordarVehiculoPendiente } from '../services/recordar-vehiculo-pendiente.js';
import {
  ValorUfNoDisponibleError,
  fechaChile,
  obtenerValorUf,
  proveedoresUfPorDefecto,
} from '../services/valor-uf.js';

/**
 * `pg.Pool` con la firma mínima que piden los reapers (`PoolLike`). Las
 * sobrecargas de `pg.Pool.query` no calzan estructuralmente con esa interfaz;
 * este adaptador las reduce a la única forma que usan, sin casts.
 */
/** editar-anular-cargas §6: recordatorios de solicitudes de cambio, por resultado. */
const recordatorioCambioCounter = getBusinessCounter('solicitud_cambio_recordatorio_total');
/** matching-desde-la-carga §3.9: recordatorios de vehículo pendiente, por resultado. */
const recordatorioVehiculoCounter = getBusinessCounter('vehiculo_pendiente_recordatorio_total');
const combustibleAnalisisCounter = getBusinessCounter('combustible_analisis_total');
const horasMotorCounter = getBusinessCounter('mantenciones_horas_motor_total');
const combustibleConfirmadaCounter = getBusinessCounter('combustible_desviacion_confirmada_total');
/** Desviaciones abiertas que la corrida dejó de encontrar y marcó, por tipo de marca. */
const combustibleMarcadaCounter = getBusinessCounter('combustible_desviacion_marcada_total');
/** fuente-combustible-por-datos: camiones por fuente detectada en cada corrida. */
const combustibleFuenteDetectadaCounter = getBusinessCounter('combustible_fuente_detectada_total');
/** asignacion-el-generador-elige §4.6: cargas que pasaron a `expirado`, por motivo. */
const cargasExpiradasCounter = getBusinessCounter('cargas_expiradas_total');

function adaptarPool(pool: pg.Pool): PoolLike & OrphanPoolLike {
  return {
    async query(sql: string, params?: unknown[]) {
      const resultado = await pool.query(sql, params);
      return { rows: resultado.rows, rowCount: resultado.rowCount };
    },
  };
}

export function createAdminJobsRoutes(opts: {
  db: Db;
  logger: Logger;
  twilioClient: WhatsAppContentSender | null;
  contentSidChatUnread: string | null;
  webAppUrl: string;
  /** Para el reaper de cuentas IdP. Null en tests sin Firebase. */
  firebaseAuth?: Auth | null;
  /** T9 SEC-001 boundary-closure — pool pg para el reaper (fetchReaperFacts). Null en tests sin DB. */
  pool?: pg.Pool | null;
  /**
   * Gap B5 — gateway de pago para el cron de membresías. ⚠️ STUBEADO: por
   * default es `noopMembershipPaymentGateway` (NO mueve dinero). Inyectable para
   * tests y para enchufar el provider real cuando exista `payment-provider`.
   */
  membershipPaymentGateway?: MembershipPaymentGateway;
  /**
   * T10-21 — publicador de `document.uploaded` para la reconciliación del
   * worker TED. Null cuando `DOCUMENT_UPLOADED_TOPIC` no está configurado.
   */
  publicarDocumentoSubido?: PublicarDocumentoSubido | null;
  /**
   * T10-24 — export del observatorio a BigQuery. Ausente cuando
   * `BIGQUERY_OBSERVATORY_DATASET` no está configurado: el job responde skip.
   */
  observatorio?: {
    datasetId: string;
    cargador: CargadorBigQuery;
    /** `OBSERVATORIO_PRESENTACION_ACTIVADA`; ausente = apagada. */
    conPresentacion?: boolean;
  };
  /**
   * T10-23 — eco-routing en tiempo real (mismas deps que `assignments`, para
   * compartir throttle). Ausente = flag `ECO_ROUTING_REALTIME_ACTIVATED` OFF.
   */
  ecoRouting?: { deps: EcoRoutingDeps; routesProjectId?: string | undefined } | undefined;
}) {
  const app = new Hono();

  /**
   * T10-24 / ADR-012 Capa 2 — tick horario: reemplaza `observatory.viajes`
   * en BigQuery con la foto de viajes entregados (load job WRITE_TRUNCATE).
   * Las vistas `urban_flow_metrics_*` se refrescan solas desde esa tabla.
   */
  app.post('/observatorio-export', async (c) => {
    const observatorio = opts.observatorio;
    if (!observatorio) {
      return c.json({ ok: true, skipped: true, reason: 'observatorio_no_configurado' });
    }
    const r = await withBusinessSpan({ name: 'observatorio.exportar' }, async (span) => {
      const res = await exportarObservatorio({
        logger: opts.logger,
        datasetId: observatorio.datasetId,
        leerViajes: () => leerViajesEntregados(opts.db),
        cargador: observatorio.cargador,
        conPresentacion: observatorio.conPresentacion === true,
      });
      setResultAttributes(span, { 'booster.observatorio.filas': res.filas });
      return res;
    });
    return c.json({ ok: true, filas: r.filas });
  });

  app.post('/eco-routing-barrido', async (c) => {
    if (!opts.ecoRouting) {
      return c.json({ ok: true, skipped: 'flag_off' });
    }
    const r = await barrerEcoRoutingTeltonika({
      db: opts.db,
      logger: opts.logger,
      routesProjectId: opts.ecoRouting.routesProjectId,
      deps: opts.ecoRouting.deps,
    });
    return c.json({ ok: true, evaluadas: r.evaluadas, resultados: r.resultados });
  });

  /** ADR-079 §4 — valor UF: CMF (si hay `CMF_API_KEY`) con respaldo SII. */
  const valorUfDe = (fecha: string) =>
    obtenerValorUf({
      db: opts.db,
      logger: opts.logger,
      fecha,
      proveedores: proveedoresUfPorDefecto(appConfig.CMF_API_KEY),
    });

  /**
   * ADR-079 §4 — tick diario: deja guardado el valor UF del día en
   * `valores_uf` (caché auditada con su fuente). 503 si ninguna fuente
   * responde, para que Cloud Scheduler reintente.
   */
  app.post('/valor-uf', async (c) => {
    try {
      const r = await withBusinessSpan({ name: 'pricing.valor_uf.obtener' }, async (span) => {
        const v = await valorUfDe(fechaChile(Date.now()));
        setResultAttributes(span, { 'booster.valor_uf.fuente': v.fuente });
        return v;
      });
      return c.json({
        ok: true,
        fecha: r.fecha,
        valor_clp: r.valorClp,
        fuente: r.fuente,
        desde_cache: r.desdeCache,
      });
    } catch (err) {
      if (err instanceof ValorUfNoDisponibleError) {
        opts.logger.error({ fecha: err.fecha, causas: err.causas }, 'valor UF no disponible');
        return c.json({ error: 'valor_uf_no_disponible', fecha: err.fecha }, 503);
      }
      throw err;
    }
  });

  /**
   * ADR-080 acción 5 — conciliación diaria del mandato de cobro: registra
   * `mora_registrada` sobre cobros vencidos y publica los gauges de caja.
   * Con MANDATO_COBRO_ACTIVATED apagado es un no-op (200, para que el
   * Scheduler no reintente).
   */
  app.post('/mandato-cobro-conciliacion', async (c) => {
    if (!appConfig.MANDATO_COBRO_ACTIVATED) {
      return c.json({ ok: true, skipped: 'mandato_cobro_desactivado' });
    }
    const r = await conciliarMandatoCobro({
      db: opts.db,
      logger: opts.logger,
      topeFloatClp: appConfig.MANDATO_COBRO_FLOAT_MAXIMO_CLP,
    });
    return c.json({
      ok: true,
      moras_registradas: r.morasRegistradas,
      liberaciones_vencidas: r.liberacionesVencidas,
      float_clp: r.floatClp,
      mora_pct_mes: r.moraPctMes,
      anticipos_pct_mes: r.anticiposPctMes,
      viajes_en_mandato: r.viajesEnMandato,
    });
  });

  /**
   * editar-anular-cargas §6.14 — recordatorio de solicitudes de cambio sin
   * responder, a la oficina de la transportista. Sin VAPID no hay push que
   * mandar: 200 con `skipped:true`, sin tocar la base.
   */
  app.post('/solicitudes-cambio-recordatorio', async (c) => {
    if (!appConfig.WEBPUSH_VAPID_PUBLIC_KEY || !appConfig.WEBPUSH_VAPID_PRIVATE_KEY) {
      return c.json({ ok: true, skipped: true, reason: 'webpush_no_configurado' });
    }
    const r = await withBusinessSpan(
      { name: 'jobs.solicitudes_cambio_recordatorio' },
      async (span) => {
        const res = await recordarSolicitudesCambio({
          db: opts.db,
          logger: opts.logger,
          intervaloMin: appConfig.CAMBIO_RECORDATORIO_INTERVALO_MIN,
        });
        setResultAttributes(span, {
          'booster.recordados': res.recordados,
          'booster.fallidos': res.fallidos,
        });
        recordatorioCambioCounter.add(res.recordados, { resultado: 'enviado' });
        recordatorioCambioCounter.add(res.fallidos, { resultado: 'fallido' });
        return res;
      },
    );
    return c.json({ ok: true, recordados: r.recordados, fallidos: r.fallidos });
  });

  /**
   * matching-desde-la-carga §3.9 / §11-3 — recordatorio 24 h / 2 h a la
   * oficina si falta el vehículo, y aviso al generador si la ventana ya
   * empezó. Sin VAPID: 200 con `skipped:true`, sin tocar la base.
   */
  app.post('/vehiculo-pendiente-recordatorio', async (c) => {
    if (!appConfig.WEBPUSH_VAPID_PUBLIC_KEY || !appConfig.WEBPUSH_VAPID_PRIVATE_KEY) {
      return c.json({ ok: true, skipped: true, reason: 'webpush_no_configurado' });
    }
    const r = await withBusinessSpan(
      { name: 'jobs.vehiculo_pendiente_recordatorio' },
      async (span) => {
        const res = await recordarVehiculoPendiente({
          db: opts.db,
          logger: opts.logger,
        });
        setResultAttributes(span, {
          'booster.recordados_oficina': res.recordadosOficina,
          'booster.avisados_generador': res.avisadosGenerador,
          'booster.fallidos': res.fallidos,
        });
        recordatorioVehiculoCounter.add(res.recordadosOficina, {
          resultado: 'oficina',
        });
        recordatorioVehiculoCounter.add(res.avisadosGenerador, {
          resultado: 'generador',
        });
        recordatorioVehiculoCounter.add(res.fallidos, { resultado: 'fallido' });
        return res;
      },
    );
    return c.json({
      ok: true,
      recordados_oficina: r.recordadosOficina,
      avisados_generador: r.avisadosGenerador,
      fallidos: r.fallidos,
    });
  });

  app.post('/chat-whatsapp-fallback', async (c) => {
    const result = await procesarMensajesNoLeidos({
      db: opts.db,
      logger: opts.logger,
      twilioClient: opts.twilioClient,
      contentSid: opts.contentSidChatUnread,
      webAppUrl: opts.webAppUrl,
    });

    return c.json({
      ok: true,
      ...result,
    });
  });

  /**
   * ADR-029 v1 / ADR-032 — tick diario de cobranza Cobra Hoy.
   *
   * Detecta adelantos `desembolsado` cuyo plazo del shipper venció y
   * los transiciona a `mora`. Idempotente, seguro de re-correr.
   *
   * Si `FACTORING_V1_ACTIVATED=false`, retorna 200 con `skipped:true`
   * (no es un error — el cron sigue activo aunque la feature esté off
   * por entornos de staging).
   */
  /**
   * `.specs/desviacion-combustible-confiable` (plan, entrega 3a): calcula el
   * análisis de combustible de 30 días de cada camión, uno a la vez, y lo
   * guarda en `analisis_combustible`. Un camión que falla no corta a los demás.
   * Antes suma las horas de motor de las mantenciones abiertas
   * (`.specs/aprovechar-teltonika`, entrega 4).
   */
  app.post('/analizar-combustible', async (c) => {
    return withBusinessSpan({ name: 'combustible.analizar_flota' }, async (span) => {
      // Va primero y aparte: es breve, y si falla no corta el análisis.
      let mantencionesContadas: number | null = null;
      try {
        mantencionesContadas = await acumularHorasMotor({ db: opts.db, ahora: new Date() });
        horasMotorCounter.add(mantencionesContadas, { resultado: 'ok' });
      } catch (err) {
        horasMotorCounter.add(1, { resultado: 'error' });
        opts.logger.error({ err }, 'mantenciones: no se pudieron sumar las horas de motor');
      }
      const resultado = await analizarCombustibleFlota({
        ahora: new Date(),
        logger: opts.logger,
        deps: depsAnalisisDb(opts.db),
      });
      setResultAttributes(span, {
        'booster.combustible.analizados': resultado.analizados,
        'booster.combustible.fallidos': resultado.fallidos,
      });
      combustibleAnalisisCounter.add(resultado.analizados, { resultado: 'ok' });
      combustibleAnalisisCounter.add(resultado.fallidos, { resultado: 'error' });
      combustibleConfirmadaCounter.add(resultado.confirmadas);
      for (const [marca, cantidad] of Object.entries(resultado.desviacionesMarcadas)) {
        combustibleMarcadaCounter.add(cantidad, { marca });
      }
      for (const [fuente, camiones] of Object.entries(resultado.detectadas)) {
        combustibleFuenteDetectadaCounter.add(camiones, { fuente });
      }
      return c.json({ ok: true, ...resultado, mantencionesContadas });
    });
  });

  /**
   * `.specs/asignacion-el-generador-elige`, frente 1 — cada 5 minutos: las
   * cargas en `ofertas_enviadas` cuya ventana de retiro terminó sin
   * transportista pasan a `expirado`. Los plazos de elección de las formas
   * nuevas de asignar se cerrarán en esta misma ruta.
   */
  app.post('/cerrar-plazos-asignacion', async (c) => {
    return withBusinessSpan({ name: 'asignacion.cerrar_plazos' }, async (span) => {
      const r = await cerrarCargasSinTransportista({ db: opts.db, logger: opts.logger });
      // «Elijo yo»: plazo para elegir vencido (ADR-095, decisión 2).
      const plazos = await cerrarPlazosDeEleccion({ db: opts.db, logger: opts.logger });
      // Las programadas que nadie eligió vuelven a ofertarse. Un matching que
      // falla deja la carga en `esperando_match` y no corta a las demás.
      // ADR-095 §1: las invitaciones directas sin respuesta pasan a otra forma.
      const directas = await cerrarInvitacionesDirectas({ db: opts.db, logger: opts.logger });
      let reofertadas = 0;
      for (const tripId of [...plazos.reabiertas, ...directas.reabiertas]) {
        try {
          await runMatching({ db: opts.db, logger: opts.logger, tripId });
          reofertadas += 1;
        } catch (err) {
          opts.logger.error({ err, tripId }, 'matching tras plazo de elección vencido falló');
        }
      }
      setResultAttributes(span, {
        'booster.cargas.expiradas': r.expiradas.length + plazos.expiradas.length,
        'booster.ofertas.expiradas': r.ofertasExpiradas,
        'booster.plazos.asignadas': plazos.asignadas.length,
        'booster.plazos.reabiertas': plazos.reabiertas.length,
      });
      cargasExpiradasCounter.add(r.expiradas.length, { motivo: 'ventana_de_retiro_vencida' });
      cargasExpiradasCounter.add(plazos.expiradas.length, { motivo: 'plazo_sin_postulantes' });
      getBusinessCounter('asignacion_elecciones_total').add(plazos.asignadas.length, {
        forma: 'elijo_yo',
        origen: 'plazo_vencido',
        resultado: 'asignada',
      });
      return c.json({
        ok: true,
        cargas_expiradas: r.expiradas.length,
        ofertas_expiradas: r.ofertasExpiradas,
        plazos_asignadas: plazos.asignadas.length,
        plazos_reabiertas: plazos.reabiertas.length,
        plazos_reofertadas: reofertadas,
        directas_reabiertas: directas.reabiertas.length,
        plazos_expiradas: plazos.expiradas.length,
      });
    });
  });

  app.post('/purgar-posiciones-movil', async (c) => {
    const result = await purgarPosicionesMovil({ db: opts.db, logger: opts.logger });
    return c.json({ ok: true, deleted: result.deleted, retention_days: result.retentionDays });
  });

  /**
   * T10-21 — reconciliación de `documentos_transporte` con el worker TED
   * (`apps/document-service`): libera `procesando` abandonados y republica
   * `pendiente` viejos a `document.uploaded`. Sin topic → 200 skipped.
   */
  app.post('/documentos-pendientes', async (c) => {
    if (!opts.publicarDocumentoSubido) {
      opts.logger.warn('documentos-pendientes: DOCUMENT_UPLOADED_TOPIC ausente, skip');
      return c.json({ ok: true, skipped: true, reason: 'topic_not_configured' });
    }
    const result = await reconciliarDocumentosPendientes({
      db: opts.db,
      logger: opts.logger,
      publicar: opts.publicarDocumentoSubido,
    });
    return c.json({
      ok: true,
      liberados: result.liberados,
      republicados: result.republicados,
      fallidos_publicacion: result.fallidosPublicacion,
    });
  });

  app.post('/cobra-hoy-cobranza', async (c) => {
    if (!appConfig.FACTORING_V1_ACTIVATED) {
      opts.logger.debug('cobra-hoy-cobranza: FACTORING_V1_ACTIVATED=false, skip');
      return c.json({ ok: true, skipped: true, reason: 'feature_disabled' });
    }
    const result = await procesarCobranzaCobraHoy({
      db: opts.db,
      logger: opts.logger,
    });
    return c.json({
      ok: true,
      moras_creadas: result.morasCreadas,
      adelantos: result.adelantos.map((a) => ({
        adelanto_id: a.adelantoId,
        empresa_carrier_id: a.empresaCarrierId,
        empresa_shipper_id: a.empresaShipperId,
        dias_vencidos: a.diasVencidos,
      })),
    });
  });

  /**
   * Gap B5 (ADR-030 §7 + ADR-031) — tick MENSUAL del cobro de cuotas de
   * membresía de los carriers en tier pagado (Standard/Pro/Premium).
   *
   * ⚠️ EL RAIL DE PAGO ESTÁ STUBEADO. El gateway default
   * (`noopMembershipPaymentGateway`) NO mueve dinero: factura, deja la
   * factura en `pending_payment_provider` y aplica el dunning (hasta 3
   * reintentos; al agotarlos → `morosa`). El cobro real llega cuando exista
   * `payment-provider` y se inyecte un gateway real.
   *
   * Gating: si `PRICING_V2_ACTIVATED=false`, 200 con `skipped:true` (no es
   * error correr el cron con la feature off — Cloud Scheduler lo trata como
   * success). Idempotente: re-correr el tick no cobra dos veces el mismo ciclo.
   */
  app.post('/cobrar-memberships-mensual', async (c) => {
    // ADR-079 §4: con v3 encendido el cobro mensual es de suscripciones en
    // UF; la membresía v2 deja de habilitar cobro alguno.
    if (appConfig.PRICING_V3_ACTIVATED) {
      const gateway = opts.membershipPaymentGateway ?? noopMembershipPaymentGateway(opts.logger);
      try {
        const r = await withBusinessSpan(
          { name: 'pricing.suscripciones_uf.cobrar' },
          async (span) => {
            const res = await cobrarSuscripcionesUf({
              db: opts.db,
              logger: opts.logger,
              gateway,
              obtenerUf: valorUfDe,
              leerConfiguracion: () => leerConfiguracionPublicada(opts.db),
            });
            setResultAttributes(span, {
              'booster.suscripciones_uf.facturas_creadas': res.facturasCreadas,
            });
            return res;
          },
        );
        return c.json({
          ok: true,
          modelo: 'v3_suscripciones_uf',
          periodo_mes: r.periodoMes,
          fecha_uf: r.fechaUf,
          uf_valor_clp: r.ufValorClp,
          uf_fuente: r.ufFuente,
          configuracion_version: r.configuracionVersion,
          evaluadas: r.evaluadas,
          facturas_creadas: r.facturasCreadas,
          reintentos: r.reintentos,
          pending_provider: r.pendingProvider,
          cobradas: r.cobradas,
          morosas: r.morosas,
          ya_facturadas: r.yaFacturadas,
          exentas: r.exentas,
          payment_rail_stubbed: true,
        });
      } catch (err) {
        if (err instanceof ValorUfNoDisponibleError) {
          opts.logger.error({ fecha: err.fecha, causas: err.causas }, 'cobro UF sin valor UF');
          return c.json({ error: 'valor_uf_no_disponible', fecha: err.fecha }, 503);
        }
        throw err;
      }
    }
    if (!appConfig.PRICING_V2_ACTIVATED) {
      opts.logger.debug('cobrar-memberships-mensual: PRICING_V2_ACTIVATED=false, skip');
      return c.json({ ok: true, skipped: true, reason: 'feature_disabled' });
    }
    const gateway = opts.membershipPaymentGateway ?? noopMembershipPaymentGateway(opts.logger);
    const result = await cobrarMembershipsMensual({
      db: opts.db,
      logger: opts.logger,
      gateway,
      pricingV2Activated: appConfig.PRICING_V2_ACTIVATED,
    });
    if (result.status === 'skipped_flag_disabled') {
      return c.json({ ok: true, skipped: true, reason: 'feature_disabled' });
    }
    return c.json({
      ok: true,
      periodo_mes: result.periodoMes,
      evaluadas: result.evaluadas,
      facturas_creadas: result.facturasCreadas,
      reintentos: result.reintentos,
      pending_provider: result.pendingProvider,
      cobradas: result.cobradas,
      morosas: result.morosas,
      ya_facturadas: result.yaFacturadas,
      // Recordatorio explícito en la respuesta: el cobro real está stubeado.
      payment_rail_stubbed: true,
    });
  });

  /**
   * T9 SEC-001 boundary-closure (SC-G5, ADR-057) — reaper de cuentas IdP
   * Google inertes. Cloud Scheduler invoca diariamente.
   *
   * **dry-run por defecto**: el modo destructivo está gateado por
   * `REAPER_DESTRUCTIVE` (config server-side, NO por el request del
   * scheduler). Con el flag OFF solo loguea/cuenta lo que haría.
   *
   * never-reapable = platform-admins (`BOOSTER_PLATFORM_ADMIN_EMAILS`) +
   * `dev@boosterchile.com`. El hard-guard real (dual-match uid+email vs
   * `usuarios`) vive en el predicado (T7).
   *
   * 503 skipped si faltan deps (firebaseAuth o pool) — Cloud Scheduler lo
   * trata como no-error pero el log queda.
   */
  app.post('/reap-inert-idp-accounts', async (c) => {
    if (!opts.firebaseAuth || !opts.pool) {
      opts.logger.warn('reap-inert-idp-accounts: firebaseAuth o pool no inyectado, skip');
      return c.json({ ok: true, skipped: true, reason: 'deps_missing' }, 503);
    }
    const pool: PoolLike = adaptarPool(opts.pool);
    const neverReapable = new Set<string>([
      ...appConfig.BOOSTER_PLATFORM_ADMIN_EMAILS,
      'dev@boosterchile.com',
    ]);
    const summary = await reapInertIdpAccounts(
      {
        auth: opts.firebaseAuth,
        fetchFacts: (account) => fetchReaperFacts(pool, account),
        logger: opts.logger,
      },
      {
        destructive: appConfig.REAPER_DESTRUCTIVE,
        graceDays: DEFAULT_REAPER_GRACE_DAYS,
        secondGraceDays: DEFAULT_REAPER_GRACE_DAYS,
        neverReapable,
        now: new Date(),
        maxDeletesPerRun: DEFAULT_MAX_DELETES_PER_RUN,
      },
    );
    return c.json({ ok: true, destructive: appConfig.REAPER_DESTRUCTIVE, ...summary });
  });

  /**
   * W1.5 (runbook activación onboarding, onboarding-flow-redesign T1.7,
   * spec §9) — reaper del usuario Firebase huérfano del onboarding
   * admin-provisioned. Antes de este handler el job solo corría como script
   * `tsx` MANUAL (higiene operacional, no una mitigación automática); este
   * endpoint es lo que permite cablearlo a Cloud Scheduler (scheduling.tf,
   * job `reap-orphan-onboarding-firebase`, arranca `paused = true`).
   *
   * **dry-run por defecto**: el modo destructivo está gateado por
   * `ONBOARDING_ORPHAN_REAPER_DESTRUCTIVE` (config server-side, NO por el
   * request del scheduler). Con el flag OFF solo loguea/cuenta lo que haría.
   *
   * 503 skipped si faltan deps (firebaseAuth o pool) — Cloud Scheduler lo
   * trata como no-error pero el log queda.
   */
  app.post('/reap-orphan-onboarding-firebase', async (c) => {
    if (!opts.firebaseAuth || !opts.pool) {
      opts.logger.warn('reap-orphan-onboarding-firebase: firebaseAuth o pool no inyectado, skip');
      return c.json({ ok: true, skipped: true, reason: 'deps_missing' }, 503);
    }
    const pool: OrphanPoolLike = adaptarPool(opts.pool);
    const summary = await reapOrphanOnboardingFirebaseUsers(
      {
        auth: opts.firebaseAuth,
        listOrphans: () => listOnboardingOrphans(pool),
        markReaped: (id) => markOnboardingOrphanReaped(pool, id),
        logger: opts.logger,
      },
      {
        destructive: appConfig.ONBOARDING_ORPHAN_REAPER_DESTRUCTIVE,
        maxDeletesPerRun: DEFAULT_ORPHAN_MAX_DELETES_PER_RUN,
      },
    );
    return c.json({
      ok: true,
      destructive: appConfig.ONBOARDING_ORPHAN_REAPER_DESTRUCTIVE,
      ...summary,
    });
  });

  return app;
}
