/**
 * Endpoints carrier-side sobre assignments:
 *
 *   - GET   /:id                       — detalle assignment + trip (P3.f bonus)
 *   - PATCH /:id/confirmar-entrega     — POD del transportista (fallback al
 *     flujo canónico del shipper PATCH /trip-requests-v2/:id/confirmar-recepcion).
 *
 * El servicio confirmarEntregaViaje() centraliza la lógica del POD;
 * este file es un wrapper thin para validar carrier-auth + exponer detalle.
 *
 * Auth: ambas rutas requieren membership transportista activa que sea dueña
 * del assignment (assignment.empresa_id === activeMembership.empresa.id).
 * Confirmar la entrega y reportar un incidente exigen además que el usuario
 * autenticado sea el conductor asignado (assignment.driver_user_id).
 * El shipper tiene su propio surface en /trip-requests-v2/:tripId — desde
 * ahí ve el assignment como sub-objeto.
 */

import { generarSignedUrlPdf, versionDePdf } from '@booster-ai/certificate-generator';
import type { Logger } from '@booster-ai/logger';
import { marcarMensajesLeidosBodySchema } from '@booster-ai/shared-schemas';
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import {
  ctxDeUserContext,
  denegarResponderCambioCarga,
  esGestor,
  puedeAsignarViaje,
  veSoloSuViaje,
} from '../auth/capacidades.js';
import {
  asignacionDelViaje,
  asignacionVigente,
  viajeDeLaAsignacion,
} from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import {
  asignacionConConductor,
  conductorDeAsignacion,
  vehiculoDeAsignacion,
} from '../db/configuracion-de-asignacion.js';
import {
  CAUSAS_DESISTIMIENTO,
  assignments,
  empresas as empresasTable,
  posicionesMovilConductor,
  telemetryPoints,
  tripChangeRequests,
  tripMetrics,
  trips,
  users as usersTable,
  vehicles,
} from '../db/schema.js';
import { validarArchivoSubido } from '../lib/archivo-subido.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { guardarFotoEntrega, leerFotoEntrega } from '../services/almacen-evidencia-entrega.js';
import {
  AssignmentNotFoundError,
  AssignmentNotMutableError,
  AssignmentNotOwnedError,
  DriverNotInCarrierError,
  VehicleNotAssignableError,
  asignarConductorAAssignment,
} from '../services/asignar-conductor-a-assignment.js';
import { buscarReemplazo } from '../services/buscar-reemplazo.js';
import { calcularMetricasEstimadas } from '../services/calcular-metricas-viaje.js';
import { cambiaComercial, cambiaHuella } from '../services/cambio-carga-valores.js';
import { explicarCoberturaCero } from '../services/clasificar-cobertura-cero.js';
import {
  type DocumentClosePolicy,
  confirmarEntregaViaje,
} from '../services/confirmar-entrega-viaje.js';
import { confirmarRecogidaViaje } from '../services/confirmar-recogida-viaje.js';
import { coordenadaGpsValidaSql } from '../services/coordenada-gps.js';
import {
  type DesistimientoListado,
  HORAS_PARA_EVIDENCIA,
  desistirDeViaje,
  listarDesistimientosDeEmpresa,
  puedeSubirEvidencia,
  registrarEvidencia,
} from '../services/desistimiento-transportista.js';
import {
  type EcoRoutingDeps,
  evaluarEcoRoutingAsignacion,
  obtenerSugerenciaRutaActiva,
  registrarRespuestaSugerenciaRuta,
} from '../services/eco-routing-tiempo-real.js';
import type { EmitirCertificadoConfig } from '../services/emitir-certificado-viaje.js';
import { estimarHuellaDeRuta } from '../services/estimar-huella-de-ruta.js';
import { MAX_FOTO_ENTREGA_BYTES, ventanaFotoEntregaAbierta } from '../services/foto-entrega.js';
import { evaluarGeofenceOrigen } from '../services/geofence-origen.js';
import { getAssignmentEcoRoute } from '../services/get-assignment-eco-route.js';
import { listarMensajesCortos, marcarMensajesLeidos } from '../services/mensajes-cortos.js';
import type { EmailSender } from '../services/notifications/email-sender.js';
import { notifyCambioCarga } from '../services/notify-cambio-carga.js';
import type { NotifyOfferDeps } from '../services/notify-offer.js';
import { obtenerTrazaCarga } from '../services/obtener-traza-carga.js';
import { POSITION_VISIBLE_STATUSES } from '../services/posicion-en-vivo.js';
import { precioOfertaTransportista } from '../services/precio-oferta.js';
import { presentacionDesdeMetricas } from '../services/presentacion-huella.js';
import { INCIDENT_TYPES, reportarIncidente } from '../services/reportar-incidente.js';
import {
  evidenciaEntregaPublica,
  resolverEvidenciaEntrega,
} from '../services/resolver-evidencia-entrega.js';
import { resumenCertificados } from '../services/resumen-certificados.js';
import { resumenRetornosDelMes } from '../services/resumen-retornos.js';
import { rutaCompartidaDelViaje } from '../services/ruta-compartida.js';
import { safeIsoString } from '../services/safe-iso-string.js';
import {
  aceptarSolicitudCambio,
  rechazarSolicitudCambio,
  solicitudPendienteDeViaje,
} from '../services/solicitud-cambio-carga.js';
import { titularCertificado } from '../services/titular-certificado.js';
import { serializeTripMetrics } from './trip-requests-v2.js';

const trazaCargaConsultasCounter = getBusinessCounter('carga_traza_consultas_total');
const huellaMesConsultasCounter = getBusinessCounter('huella_mes_transportista_consultas_total');
const retornosMesConsultasCounter = getBusinessCounter(
  'retornos_mes_transportista_consultas_total',
);
const certificadoEnviadoClienteCounter = getBusinessCounter('certificado_enviado_cliente_total');
/** Vigencia del enlace firmado al PDF que recibe el cliente: 7 días, el máximo de GCS V4. */
const ENLACE_CLIENTE_SEGUNDOS = 7 * 24 * 3600;
/**
 * T7 (medicion-huella-segmento): recogidas confirmadas por el endpoint. Atributos
 * `via` (conductor|carrier), `picked_up_at_source` (cliente = cruce del geofence
 * aportado por la PWA; servidor = tap manual) y `already_picked_up` (repetición
 * idempotente, distinguible para no inflar el conteo de recogidas nuevas).
 */
const recogidasConfirmadasCounter = getBusinessCounter('recogidas_confirmadas_total');
/** foto-entrega: subidas de la foto de la entrega, por resultado. */
const fotosEntregaCounter = getBusinessCounter('fotos_entrega_total');
/** viaje-por-fases §3.3: consultas de llegada al destino, por estado. */
const llegadasConsultadasCounter = getBusinessCounter('llegadas_destino_consultadas_total');
/** editar-anular-cargas §6: respuestas del transportista a un cambio de carga. */
const solicitudCambioCounter = getBusinessCounter('solicitud_cambio_total');
/** Ids de las rutas de solicitudes: un id mal formado es un recurso que no existe (404). */
const idsSolicitudSchema = z.object({ id: z.string().uuid(), sid: z.string().uuid() });
const idsSolicitudInvalidos = (r: { success: boolean }, c: Context) =>
  r.success ? undefined : c.json({ error: 'not_found', code: 'not_found' }, 404);
/** Body de `POST /:id/solicitudes-cambio/:sid/rechazar` (§6.10). */
const rechazarCambioBodySchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });
/** editar-anular-cargas §6: recogidas o entregas frenadas por un cambio de carga pendiente. */
const recogidaBloqueadaCambioCounter = getBusinessCounter('recogida_bloqueada_cambio_total');

/**
 * Query de `GET /assignments` (`.specs/frente5-fusion-pantallas` §3). Sin
 * `estado` responde lo de siempre: los viajes en curso.
 */
const listaQuerySchema = z.object({
  estado: z.enum(['en_curso', 'entregados']).optional().default('en_curso'),
});
/** Tope de la vista de entregados: los más recientes. */
const MAX_ENTREGADOS = 50;

/** La cifra de huella de una fila del listado, con la presentación de su sello. */
function huellaDeLista(r: {
  metricsTripId: string | null;
  kgco2eEstimated: string | null;
  kgco2eActual: string | null;
  certificationLevel: Parameters<typeof presentacionDesdeMetricas>[0]['certificationLevel'];
  routeDataSource: Parameters<typeof presentacionDesdeMetricas>[0]['routeDataSource'];
  coveragePct: string | number | null;
}): { kg_co2e: string; presentacion: ReturnType<typeof presentacionDesdeMetricas> } | null {
  const kg = r.kgco2eActual ?? r.kgco2eEstimated;
  if (!r.metricsTripId || kg == null) {
    return null;
  }
  return { kg_co2e: kg, presentacion: presentacionDesdeMetricas(r) };
}

/** Query de `GET /assignments/:id/traza`: cap de puntos (default 800, máx 2000). */
const trazaCargaQuerySchema = z.object({
  maxPuntos: z.coerce.number().int().min(2).max(2000).optional().default(800),
});

/**
 * Body opcional de `PATCH /:id/confirmar-recogida` (T9, medicion-huella-segmento):
 * `picked_up_at` = instante del cruce del geofence del origen, aportado por la
 * PWA. Sin body (tap manual) → el service usa `now`. Zod valida la forma; las
 * cotas temporales las aplica `confirmarRecogidaViaje`.
 */
const confirmarRecogidaBodySchema = z.object({
  picked_up_at: z.string().datetime({ offset: true }).optional(),
});

/**
 * Body opcional de `PATCH /:id/confirmar-entrega` (viaje-por-fases §3.1): la
 * posición del teléfono al confirmar, como respaldo de la que el servidor ya
 * tiene, y el nombre de quien recibió. Sin body, la entrega se confirma igual.
 */
const posicionTelefonoSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timestamp_device: z.string().datetime({ offset: true }),
  speed_kmh: z.number().min(0).max(300).nullable().optional(),
});

const confirmarEntregaBodySchema = z
  .object({
    posicion: posicionTelefonoSchema.optional(),
    receptor_nombre: z.string().trim().max(120).optional(),
  })
  .optional();

/** Body de `POST /:id/llegada`: la última posición que conoce el teléfono, si la hay. */
const llegadaBodySchema = z.object({ posicion: posicionTelefonoSchema.optional() });

function posicionDelTelefono(p: z.infer<typeof posicionTelefonoSchema> | undefined) {
  return p
    ? {
        lat: p.latitude,
        lng: p.longitude,
        timestamp: new Date(p.timestamp_device),
        speedKmh: p.speed_kmh ?? null,
      }
    : null;
}

export function createAssignmentsRoutes(opts: {
  db: Db;
  logger: Logger;
  certConfig?: Partial<EmitirCertificadoConfig>;
  /**
   * Bucket de la foto de entrega (`.specs/foto-entrega`): un bucket GCS o
   * `file:<dir>` en pruebas. Ausente: subir responde 503 y leer, 404.
   */
  deliveryEvidenceBucket?: string | undefined;
  /**
   * Correo saliente (`.specs/frente2-cierre` D2): «Enviar al cliente» del
   * certificado de un viaje propio. Ausente: el envío responde 503.
   */
  emailSender?: EmailSender;
  /**
   * Política de cierre flexible documental (ADR-070, F4-4a). Si se provee y el
   * flag está ON, el cierre POD del carrier exige ≥1 documento subido (según
   * fecha de corte). Ausente → sin precondición documental.
   */
  documentClosePolicy?: DocumentClosePolicy | undefined;
  /**
   * GCP project ID — usado como X-Goog-User-Project en Routes API (ADR-038).
   * Si está presente, el endpoint /assignments/:id/eco-route fetches polyline
   * desde Routes API via ADC; si no, devuelve { polyline_encoded: null,
   * status: 'no_routes_api_key' } sin error.
   */
  routesProjectId?: string | undefined;
  /**
   * Radio (m) del geofence del origen (`config.GEOFENCE_RADIUS_M`, T8/T9). Con
   * él, `POST /:id/driver-position` responde el veredicto `geofence` para que la
   * PWA sugiera la recogida.
   */
  geofenceRadiusM: number;
  /**
   * Eco-routing en tiempo real (T10-23). Presente solo con el flag
   * `ECO_ROUTING_REALTIME_ACTIVATED`: cada posición del viaje recogido dispara
   * una evaluación best-effort. Ausente → `driver-position` no evalúa.
   */
  ecoRouting?: EcoRoutingDeps | undefined;
  /**
   * Aviso de oferta a los transportistas: lo usa el matching que busca
   * reemplazo cuando el asignado desiste (ADR-095 §4). Ausente: las ofertas
   * se crean sin avisar.
   */
  notify?: NotifyOfferDeps | undefined;
}) {
  const app = new Hono();

  /**
   * ADR-095 §5: desiste quien gestiona la transportista (dueño, administrador
   * o despachador). El conductor y el visualizador no.
   */
  const denegarDesistir = (c: Context, userContext: Parameters<typeof ctxDeUserContext>[0]) => {
    const ctx = ctxDeUserContext(userContext);
    return ctx && puedeAsignarViaje(ctx)
      ? null
      : c.json(
          { error: 'forbidden', code: 'capability_denied', capability: 'puedeAsignarViaje' },
          403,
        );
  };

  const desistimientoDto = (d: DesistimientoListado) => ({
    id: d.id,
    tracking_code: d.trackingCode,
    origen: d.origen,
    destino: d.destino,
    desistido_en: d.desistidoEn,
    tardio: d.tardio,
    no_presentacion: d.noPresentacion,
    causa: d.causa,
    tiene_respaldo: d.tieneEvidencia,
    resolucion: d.resolucion,
  });

  function requireCarrierAuth(c: Context) {
    const userContext = c.get('userContext');
    if (!userContext) {
      opts.logger.error({ path: c.req.path }, '/assignments without userContext');
      return { ok: false as const, response: c.json({ error: 'unauthorized' }, 401) };
    }
    const active = userContext.activeMembership;
    if (!active) {
      return {
        ok: false as const,
        response: c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403),
      };
    }
    if (!active.empresa.isTransportista) {
      return {
        ok: false as const,
        response: c.json({ error: 'not_a_carrier', code: 'not_a_carrier' }, 403),
      };
    }
    if (active.empresa.status !== 'activa') {
      return {
        ok: false as const,
        response: c.json({ error: 'empresa_not_active', code: 'empresa_not_active' }, 403),
      };
    }
    return { ok: true as const, userContext, activeMembership: active };
  }

  // ---------------------------------------------------------------------
  // GET / — servicios (assignments) de la empresa activa.
  //
  // Existe porque no había forma de LLEGAR a asignar un conductor. La
  // pantalla que lo hace (`/app/asignaciones/:id`, con el DriverAssignmentCard)
  // no estaba en el menú: los únicos dos enlaces salían de Cobra Hoy y
  // Liquidaciones, dos pantallas de plata. Medido en prod el 2026-08-03: 0 de
  // 6 conductores activados y **0 asignaciones con conductor**, con 1 activa.
  // Sin `conductor_id` el reporte de GPS rechaza y el dashboard del conductor
  // queda vacío — el eslabón roto estaba acá, aguas arriba.
  //
  // Espejo de `GET /me/assignments` (routes/me.ts) pero scopeado por
  // `empresa_id` en vez de `driver_user_id`, y con `driver` explícito: ese
  // campo es el que marca la fila como "sin conductor" en la UI.
  //
  // Auth: `requireCarrierAuth` — igual que el resto del router. Sin rol-gate:
  // VER la lista lo puede hacer cualquier miembro de la empresa (ya podía ver
  // `GET /:id`); ASIGNAR sigue exigiendo `dueno|admin|despachador` en
  // `POST /:id/asignar-conductor`.
  //
  // Sin paginación a propósito: un transportista corre unidades, no miles. Si
  // eso cambia se agrega un `limit` explícito — un tope implícito acá sería
  // peor que ninguno, porque escondería servicios sin avisar.
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // Desistimiento del transportista (ADR-095 §4;
  // `.specs/asignacion-el-generador-elige`, frente 4).
  //
  // GET  /desistimientos — los de la empresa en los últimos 90 días, con su
  //   suspensión vigente si la hay.
  // POST /desistimientos/:id/evidencia — respaldo de la causa declarada
  //   (JPEG o PNG, 8 MB), dentro de 24 horas.
  // POST /:id/desistir — más abajo, junto a las demás acciones del viaje.
  //
  // Solo quien gestiona la transportista (ADR-095 §5): el conductor no.
  // ---------------------------------------------------------------------
  app.get('/desistimientos', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const sinPermiso = denegarDesistir(c, auth.userContext);
    if (sinPermiso) {
      return sinPermiso;
    }
    const r = await listarDesistimientosDeEmpresa(opts.db, {
      empresaId: auth.activeMembership.empresa.id,
    });
    const ahora = Date.now();
    return c.json({
      suspension: {
        hasta: r.suspension.hasta,
        en_revision: r.suspension.revision,
        puntos: r.suspension.puntos,
      },
      desistimientos: r.desistimientos.map((d) => ({
        ...desistimientoDto(d),
        puede_subir_respaldo:
          d.resolucion === 'pendiente' &&
          ahora - d.desistidoEn.getTime() <= HORAS_PARA_EVIDENCIA * 3_600_000,
      })),
    });
  });

  app.post('/desistimientos/:id/evidencia', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const sinPermiso = denegarDesistir(c, auth.userContext);
    if (sinPermiso) {
      return sinPermiso;
    }
    const desistimientoId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;
    return await withBusinessSpan(
      {
        name: 'asignacion.desistimiento_evidencia',
        attributes: { 'booster.desistimiento_id': desistimientoId },
      },
      async (span) => {
        const responder = (
          status: 400 | 404 | 409 | 413 | 500 | 503,
          body: { error: string; code: string; [k: string]: unknown },
        ) => {
          setResultAttributes(span, { 'booster.desistimiento.evidencia': body.code });
          return c.json(body, status);
        };
        const permitido = await puedeSubirEvidencia(opts.db, { desistimientoId, empresaId });
        if (!permitido.ok) {
          return responder(permitido.code === 'desistimiento_not_found' ? 404 : 409, {
            error: permitido.code,
            code: permitido.code,
          });
        }
        if (!opts.deliveryEvidenceBucket) {
          opts.logger.error(
            { desistimientoId },
            'DELIVERY_EVIDENCE_BUCKET ausente: respaldo no guardado',
          );
          return responder(503, { error: 'storage_unavailable', code: 'storage_unavailable' });
        }
        const formData = await c.req.formData().catch(() => null);
        const file = formData?.get('file');
        if (!(file instanceof File)) {
          return responder(400, { error: 'file_missing', code: 'file_missing' });
        }
        if (file.size > MAX_FOTO_ENTREGA_BYTES) {
          return responder(413, {
            error: 'file_too_large',
            code: 'file_too_large',
            max_bytes: MAX_FOTO_ENTREGA_BYTES,
          });
        }
        const validado = await validarArchivoSubido(file);
        if (!validado.ok) {
          return responder(validado.status, validado.body);
        }
        if (validado.mime === 'application/pdf') {
          return responder(400, { error: 'mime_not_allowed', code: 'mime_not_allowed' });
        }
        let ruta: string;
        try {
          ruta = await guardarFotoEntrega({
            bucket: opts.deliveryEvidenceBucket,
            assignmentId: desistimientoId,
            buffer: validado.buffer,
            mime: validado.mime,
            carpeta: 'desistimientos',
          });
        } catch (err) {
          opts.logger.error(
            { err, desistimientoId },
            'no se pudo guardar el respaldo del desistimiento',
          );
          return responder(500, { error: 'upload_failed', code: 'upload_failed' });
        }
        const r = await registrarEvidencia(opts.db, { desistimientoId, empresaId, ruta });
        if (!r.ok) {
          return responder(409, { error: r.code, code: r.code });
        }
        setResultAttributes(span, { 'booster.desistimiento.evidencia': 'guardada' });
        return c.json({ ok: true }, 201);
      },
    );
  });

  const desistirBodySchema = z.object({
    causa: z.enum(CAUSAS_DESISTIMIENTO).optional(),
    causa_detalle: z.string().trim().max(500).optional(),
  });

  app.post('/:id/desistir', zValidator('json', desistirBodySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const sinPermiso = denegarDesistir(c, auth.userContext);
    if (sinPermiso) {
      return sinPermiso;
    }
    const assignmentId = c.req.param('id');
    const body = c.req.valid('json');
    return await withBusinessSpan(
      { name: 'asignacion.desistir', attributes: { 'booster.assignment_id': assignmentId } },
      async (span) => {
        const r = await desistirDeViaje(
          { db: opts.db, logger: opts.logger },
          {
            assignmentId,
            empresaId: auth.activeMembership.empresa.id,
            userId: auth.userContext.user.id,
            causa: body.causa,
            causaDetalle: body.causa_detalle,
          },
        );
        if (!r.ok) {
          setResultAttributes(span, { 'booster.desistimiento.resultado': r.code });
          return r.code === 'assignment_not_found'
            ? c.json({ error: r.code, code: r.code }, 404)
            : c.json({ error: r.code, code: r.code, estado: r.estado }, 409);
        }
        const d = r.desistimiento;
        setResultAttributes(span, {
          'booster.desistimiento.resultado': 'registrado',
          'booster.desistimiento.tardio': d.tardio,
        });
        getBusinessCounter('asignacion_desistimientos_total').add(1, {
          tipo: 'desistimiento',
          tardio: String(d.tardio),
          con_causa: String(d.causa !== null),
        });
        // ADR-095 §4: Booster busca reemplazo de inmediato.
        const reemplazo = await buscarReemplazo({
          db: opts.db,
          logger: opts.logger,
          tripId: d.tripId,
          notify: opts.notify,
        });
        return c.json({
          desistimiento: {
            id: d.id,
            tracking_code: d.trackingCode,
            tardio: d.tardio,
            motivo_tardio: d.motivoTardio,
            causa: d.causa,
            // Con causa declarada no cuenta mientras Booster no la resuelva.
            cuenta: d.tardio && d.causa === null,
          },
          suspension: {
            hasta: d.suspension.hasta,
            en_revision: d.suspension.revision,
            puntos: d.suspension.puntos,
          },
          reemplazo_ofertado_a: reemplazo?.ofertas ?? 0,
        });
      },
    );
  });

  // ---------------------------------------------------------------------
  // GET /assignments/huella-mes — huella de los viajes de la empresa
  // transportista certificados en el mes en curso (hora de Santiago),
  // separada por presentación de ADR-091 (`.specs/frente2-cierre` §3.1). La
  // muestran el Inicio del transportista y el de Booster Fleet.
  // ---------------------------------------------------------------------
  app.get('/huella-mes', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const empresaId = auth.activeMembership.empresa.id;
    const resumen = await withBusinessSpan(
      { name: 'huella.mes_transportista', attributes: { 'booster.empresa_id': empresaId } },
      async (span) => {
        const r = await resumenCertificados({
          db: opts.db,
          transportistaEmpresaId: empresaId,
          mesDe: new Date(),
        });
        setResultAttributes(span, { 'booster.huella.certificados': r.certificados });
        return r;
      },
    );
    huellaMesConsultasCounter.add(1);
    return c.json({ resumen });
  });

  // ---------------------------------------------------------------------
  // GET /assignments/retornos-mes — retornos vacíos y kilómetros vacíos
  // evitados de la empresa transportista en el mes en curso, hora de Santiago
  // (`.specs/retornos-vacios`). Solo lee; es una estimación por geometría
  // entre los viajes registrados, y la web la muestra con el sello «Estimado».
  // ---------------------------------------------------------------------
  app.get('/retornos-mes', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const empresaId = auth.activeMembership.empresa.id;
    const resumen = await withBusinessSpan(
      { name: 'retornos.mes_transportista', attributes: { 'booster.empresa_id': empresaId } },
      async (span) => {
        const r = await resumenRetornosDelMes({
          db: opts.db,
          transportistaEmpresaId: empresaId,
          ahora: new Date(),
        });
        setResultAttributes(span, {
          'booster.retornos.viajes_entregados': r.viajesEntregados,
          'booster.retornos.vacios': r.retornos.vacios,
          'booster.retornos.con_carga': r.retornos.conCarga,
        });
        return r;
      },
    );
    retornosMesConsultasCounter.add(1);
    return c.json({
      mes: resumen.mes,
      viajes_entregados: resumen.viajesEntregados,
      sin_ubicacion: resumen.sinUbicacion,
      retornos: {
        con_carga: resumen.retornos.conCarga,
        vacios: resumen.retornos.vacios,
        por_resolver: resumen.retornos.porResolver,
      },
      km_vacios: resumen.kmVacios,
      km_evitados: resumen.kmEvitados,
      km_evitados_spot: resumen.kmEvitadosSpot,
      ventana_horas: resumen.ventanaHoras,
    });
  });

  app.get('/', zValidator('query', listaQuerySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const soloEntregados = c.req.valid('query').estado === 'entregados';

    // Estados operacionales. Los terminales (entregado, cancelado) quedan
    // fuera: esta pantalla es para despachar, no para consultar histórico.
    const ACTIVE_STATUSES = ['asignado', 'recogido'] as const;
    // Excepción (editar-anular-cargas §9, badge «Cancelado por el generador»):
    // los servicios que el generador canceló en las últimas 72 horas siguen
    // en la lista. Decisión interna: una ventana corta basta para que la
    // oficina se entere aunque no haya abierto la app el día de la
    // cancelación (un fin de semana largo cabe), sin convertir la pantalla
    // de despacho en histórico. Pasadas las 72 horas desaparecen.
    const VENTANA_CANCELADAS_MS = 72 * 60 * 60 * 1000;
    const canceladasDesde = new Date(Date.now() - VENTANA_CANCELADAS_MS);
    // CHEQUEOS_REEMPLAZADOS assignments-lista: el listado no tenía rol.
    // Sin contexto se niega: no se entrega la lista completa.
    const ctxLista = ctxDeUserContext(auth.userContext);
    if (!ctxLista) {
      return c.json({ error: 'forbidden', code: 'capability_denied' }, 403);
    }
    const filtroConductor = veSoloSuViaje(ctxLista)
      ? [asignacionConConductor(auth.userContext.user.id)]
      : [];
    const consulta = opts.db
      .select({
        assignmentId: assignments.id,
        assignmentStatus: assignments.status,
        acceptedAt: assignments.acceptedAt,
        pickedUpAt: assignments.pickedUpAt,
        deliveredAt: assignments.deliveredAt,
        agreedPriceClp: assignments.agreedPriceClp,
        cancelledAt: assignments.cancelledAt,
        cancelledByActor: assignments.cancelledByActor,
        cancellationReason: assignments.cancellationReason,
        driverUserId: conductorDeAsignacion,
        driverName: usersTable.fullName,
        vehicleId: vehiculoDeAsignacion,
        vehiclePlate: vehicles.plate,
        tripId: trips.id,
        trackingCode: trips.trackingCode,
        tripStatus: trips.status,
        // Viaje propio o de Booster Spot (`viajes.origen_alta`).
        origenAlta: trips.origenAlta,
        originAddressRaw: trips.originAddressRaw,
        originRegionCode: trips.originRegionCode,
        destinationAddressRaw: trips.destinationAddressRaw,
        destinationRegionCode: trips.destinationRegionCode,
        cargoType: trips.cargoType,
        cargoWeightKg: trips.cargoWeightKg,
        pickupWindowStart: trips.pickupWindowStart,
        pickupWindowEnd: trips.pickupWindowEnd,
        // Huella del viaje, para la vista de entregados.
        metricsTripId: tripMetrics.tripId,
        kgco2eEstimated: tripMetrics.carbonEmissionsKgco2eEstimated,
        kgco2eActual: tripMetrics.carbonEmissionsKgco2eActual,
        certificationLevel: tripMetrics.certificationLevel,
        routeDataSource: tripMetrics.routeDataSource,
        coveragePct: tripMetrics.coveragePct,
        // editar-anular-cargas §6.11: datos libres y si hay un cambio sin responder.
        consigneeName: trips.consigneeName,
        consigneeWhatsappE164: trips.consigneeWhatsappE164,
        notes: trips.notes,
        reference: trips.reference,
        cambioPendienteEn: sql<Date | string | null>`(
          select ${tripChangeRequests.createdAt} from ${tripChangeRequests}
          where ${tripChangeRequests.tripId} = ${trips.id}
            and ${tripChangeRequests.status} = 'pendiente'
          limit 1
        )`,
      })
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .leftJoin(vehicles, eq(vehicles.id, vehiculoDeAsignacion))
      .leftJoin(usersTable, eq(usersTable.id, conductorDeAsignacion))
      .leftJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
      .where(
        and(
          eq(assignments.empresaId, auth.activeMembership.empresa.id),
          soloEntregados
            ? eq(assignments.status, 'entregado')
            : or(
                inArray(assignments.status, ACTIVE_STATUSES),
                and(
                  eq(assignments.status, 'cancelado'),
                  eq(assignments.cancelledByActor, 'generador_carga'),
                  gte(assignments.cancelledAt, canceladasDesde),
                ),
              ),
          ...filtroConductor,
        ),
      );
    const rows = soloEntregados
      ? await consulta.orderBy(desc(assignments.deliveredAt)).limit(MAX_ENTREGADOS)
      : await consulta.orderBy(desc(assignments.acceptedAt));

    return c.json({
      assignments: rows.map((r) => {
        // §6.11: `cancelacion {por_actor, razon, en}` o null si no aplica.
        const cancelacion =
          r.assignmentStatus === 'cancelado' && r.cancelledByActor
            ? {
                por_actor: r.cancelledByActor,
                razon: r.cancellationReason ?? null,
                en: safeIsoString(r.cancelledAt),
              }
            : null;
        return {
          id: r.assignmentId,
          status: r.assignmentStatus,
          accepted_at: safeIsoString(r.acceptedAt),
          picked_up_at: safeIsoString(r.pickedUpAt),
          delivered_at: safeIsoString(r.deliveredAt),
          agreed_price_clp: r.agreedPriceClp,
          // Cifra con su sello (ADR-091); null si el viaje no tiene huella.
          huella: huellaDeLista(r),
          // `null` explícito, no campo ausente: la UI necesita distinguir "sin
          // conductor" de "no me lo mandaron".
          driver: r.driverUserId
            ? { user_id: r.driverUserId, full_name: r.driverName ?? null }
            : null,
          vehicle: r.vehicleId ? { id: r.vehicleId, plate: r.vehiclePlate ?? null } : null,
          trip: {
            id: r.tripId,
            tracking_code: r.trackingCode,
            status: r.tripStatus,
            origen_alta: r.origenAlta,
            origin: { address_raw: r.originAddressRaw, region_code: r.originRegionCode },
            destination: {
              address_raw: r.destinationAddressRaw,
              region_code: r.destinationRegionCode,
            },
            cargo_type: r.cargoType,
            cargo_weight_kg: r.cargoWeightKg,
            pickup_window_start: safeIsoString(r.pickupWindowStart),
            pickup_window_end: safeIsoString(r.pickupWindowEnd),
            consignee: { name: r.consigneeName, phone_e164: r.consigneeWhatsappE164 },
            notes: r.notes,
            reference: r.reference,
            // El listado solo marca el servicio; el diff vive en el detalle.
            cambio_pendiente: r.cambioPendienteEn
              ? { existe: true, creado_en: safeIsoString(r.cambioPendienteEn) }
              : null,
            cancelacion,
          },
          cancelacion,
        };
      }),
    });
  });

  // ---------------------------------------------------------------------
  // GET /:id — detalle del assignment + trip para el carrier.
  //
  // El carrier entra a /app/asignaciones/:id después de aceptar una oferta
  // y necesita header con tracking_code, ruta origen→destino, status, y
  // datos del vehículo/driver asignado. El shipper tiene su propio surface
  // (/app/cargas/:id) que ya devuelve esto desde GET /trip-requests-v2/:id.
  //
  // Forma de respuesta espejo (parcial) de GET /trip-requests-v2/:id, pero:
  //   - origin/destination como objetos {address_raw, region_code} para
  //     que el frontend no tenga que aplanar dos shapes distintos.
  //   - assignment.ubicacion_actual incluida (último punto del vehículo)
  //     porque el carrier surface también muestra "tu vehículo está en X"
  //     como confirmación de que el GPS llega al backend.
  // ---------------------------------------------------------------------
  app.get('/:id', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    // CHEQUEOS_REEMPLAZADOS assignments-lista: sin contexto no se abre el detalle.
    const ctxDetalle = ctxDeUserContext(auth.userContext);
    if (!ctxDetalle) {
      return c.json({ error: 'forbidden', code: 'capability_denied' }, 403);
    }
    const assignmentId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;

    // Una sola query: assignment + trip + carrier empresa + shipper empresa
    // (alias) + vehicle + driver.
    // No hacemos chequeo previo de ownership porque si el WHERE no matchea
    // devuelve [], y respondemos 404 como cualquier otro recurso ajeno.
    // Joineamos `empresas` 2 veces:
    //   - empresasTable (sin alias) := carrier de assignment.empresaId,
    //     usado para el title que ya estaba (assignment.empresa_legal_name).
    //   - empresaShipper (alias)    := generador de carga del trip,
    //     necesario para el title del ChatPanel del lado carrier (mostrar
    //     "Chat con [shipper]" en vez de la propia empresa carrier).
    const empresaShipper = alias(empresasTable, 'empresa_shipper');

    const [row] = await opts.db
      .select({
        // assignment
        assignmentId: assignments.id,
        assignmentStatus: assignments.status,
        agreedPriceClp: assignments.agreedPriceClp,
        acceptedAt: assignments.acceptedAt,
        pickedUpAt: assignments.pickedUpAt,
        deliveredAt: assignments.deliveredAt,
        deliveryPositionStatus: assignments.deliveryPositionStatus,
        deliveryDistanceM: assignments.deliveryDistanceM,
        deliveryReceiverName: assignments.deliveryReceiverName,
        deliveryEvidenceUrl: assignments.deliveryEvidenceUrl,
        cancelledAt: assignments.cancelledAt,
        cancelledByActor: assignments.cancelledByActor,
        cancellationReason: assignments.cancellationReason,
        empresaIdAssign: assignments.empresaId,
        empresaLegalName: empresasTable.legalName,
        vehicleId: vehiculoDeAsignacion,
        vehiclePlate: vehicles.plate,
        vehicleStatus: vehicles.vehicleStatus,
        vehicleType: vehicles.vehicleType,
        // editar-anular-cargas §9: avisar antes de aceptar un peso que no cabe.
        vehicleCapacityKg: vehicles.capacityKg,
        driverUserId: conductorDeAsignacion,
        driverName: usersTable.fullName,
        // trip
        tripId: trips.id,
        trackingCode: trips.trackingCode,
        tripStatus: trips.status,
        originAddressRaw: trips.originAddressRaw,
        originRegionCode: trips.originRegionCode,
        destinationAddressRaw: trips.destinationAddressRaw,
        destinationRegionCode: trips.destinationRegionCode,
        cargoType: trips.cargoType,
        cargoWeightKg: trips.cargoWeightKg,
        cargoVolumeM3: trips.cargoVolumeM3,
        pickupWindowStart: trips.pickupWindowStart,
        pickupWindowEnd: trips.pickupWindowEnd,
        proposedPriceClp: trips.proposedPriceClp,
        comisionPctAplicada: trips.comisionPctAplicada,
        // editar-anular-cargas §12-P4: datos libres que ve la transportista.
        consigneeName: trips.consigneeName,
        consigneeWhatsappE164: trips.consigneeWhatsappE164,
        notes: trips.notes,
        reference: trips.reference,
        shipperLegalName: empresaShipper.legalName,
      })
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .leftJoin(empresasTable, eq(empresasTable.id, assignments.empresaId))
      .leftJoin(empresaShipper, eq(empresaShipper.id, trips.generadorCargaEmpresaId))
      .leftJoin(vehicles, eq(vehicles.id, vehiculoDeAsignacion))
      .leftJoin(usersTable, eq(usersTable.id, conductorDeAsignacion))
      .where(eq(assignments.id, assignmentId))
      .limit(1);

    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (row.empresaIdAssign !== empresaId) {
      return c.json({ error: 'forbidden_owner_mismatch', code: 'forbidden_owner_mismatch' }, 403);
    }
    // CHEQUEOS_REEMPLAZADOS assignments-lista: el detalle incluye ubicación.
    if (veSoloSuViaje(ctxDetalle) && row.driverUserId !== auth.userContext.user.id) {
      return c.json({ error: 'forbidden', code: 'solo_su_viaje' }, 403);
    }

    // editar-anular-cargas §6.11: la oficina ve el cambio propuesto completo;
    // el conductor solo sabe que existe (§12-P7).
    const pendiente =
      row.tripStatus === 'asignado' ? await solicitudPendienteDeViaje(opts.db, row.tripId) : null;
    const cambioPendiente = pendiente
      ? veSoloSuViaje(ctxDetalle)
        ? { existe: true as const, creado_en: pendiente.creado_en }
        : {
            existe: true as const,
            id: pendiente.id,
            cambios: pendiente.cambios,
            valores_anteriores: pendiente.valores_anteriores,
            creado_en: pendiente.creado_en,
          }
      : null;

    // Última ubicación del vehículo asignado (si tiene Teltonika emitiendo).
    // Solo con el viaje en curso: fuera de eso no se lee la telemetría
    // (.specs/posicion-detalle-asignacion-por-estado).
    let ubicacionActual: {
      timestamp_device: string;
      latitude: number | null;
      longitude: number | null;
      speed_kmh: number | null;
      angle_deg: number | null;
    } | null = null;
    if (row.vehicleId && POSITION_VISIBLE_STATUSES.has(row.tripStatus)) {
      const [last] = await opts.db
        .select({
          timestampDevice: telemetryPoints.timestampDevice,
          latitude: telemetryPoints.latitude,
          longitude: telemetryPoints.longitude,
          speedKmh: telemetryPoints.speedKmh,
          angleDeg: telemetryPoints.angleDeg,
        })
        .from(telemetryPoints)
        // Última posición VÁLIDA: descarta null + "null island" (0,0) para no
        // plantar el marcador en el Golfo de Guinea. Ver `coordenada-gps.ts`.
        .where(
          and(
            eq(telemetryPoints.vehicleId, row.vehicleId),
            coordenadaGpsValidaSql(telemetryPoints.latitude, telemetryPoints.longitude),
          ),
        )
        .orderBy(desc(telemetryPoints.timestampDevice))
        .limit(1);
      if (last) {
        ubicacionActual = {
          timestamp_device: last.timestampDevice.toISOString(),
          latitude: last.latitude != null ? Number.parseFloat(last.latitude) : null,
          longitude: last.longitude != null ? Number.parseFloat(last.longitude) : null,
          speed_kmh: last.speedKmh,
          angle_deg: last.angleDeg,
        };
      }
    }

    return c.json({
      trip_request: {
        id: row.tripId,
        tracking_code: row.trackingCode,
        status: row.tripStatus,
        origin: {
          address_raw: row.originAddressRaw,
          region_code: row.originRegionCode,
        },
        destination: {
          address_raw: row.destinationAddressRaw,
          region_code: row.destinationRegionCode,
        },
        cargo_type: row.cargoType,
        cargo_weight_kg: row.cargoWeightKg,
        cargo_volume_m3: row.cargoVolumeM3,
        pickup_window_start: row.pickupWindowStart?.toISOString() ?? null,
        pickup_window_end: row.pickupWindowEnd?.toISOString() ?? null,
        // ADR-094, frente 3: en una carga con tasa congelada el precio
        // publicado es el del viaje, que el transportista no ve. Va lo que
        // él recibe; sin tasa congelada, el precio publicado.
        proposed_price_clp: precioOfertaTransportista({
          precioPublicadoClp: row.proposedPriceClp,
          comisionPctAplicada: row.comisionPctAplicada,
        }),
        shipper_legal_name: row.shipperLegalName,
        consignee: { name: row.consigneeName, phone_e164: row.consigneeWhatsappE164 },
        notes: row.notes,
        reference: row.reference,
        cambio_pendiente: cambioPendiente,
      },
      assignment: {
        id: row.assignmentId,
        status: row.assignmentStatus,
        agreed_price_clp: row.agreedPriceClp,
        accepted_at: row.acceptedAt?.toISOString() ?? null,
        picked_up_at: row.pickedUpAt?.toISOString() ?? null,
        delivered_at: row.deliveredAt?.toISOString() ?? null,
        // viaje-por-fases §3.5: evidencia de posición de la entrega.
        evidencia_entrega: evidenciaEntregaPublica(row),
        cancelled_at: row.cancelledAt?.toISOString() ?? null,
        // Quién canceló y por qué: el banner de la transportista (editar-anular-cargas §9).
        cancelled_by_actor: row.cancelledByActor ?? null,
        cancellation_reason: row.cancellationReason ?? null,
        empresa_id: row.empresaIdAssign,
        empresa_legal_name: row.empresaLegalName,
        vehicle_id: row.vehicleId,
        vehicle_plate: row.vehiclePlate,
        vehicle_status: row.vehicleId ? (row.vehicleStatus ?? null) : null,
        vehicle_type: row.vehicleType,
        vehicle_capacity_kg: row.vehicleId ? (row.vehicleCapacityKg ?? null) : null,
        driver_user_id: row.driverUserId,
        driver_name: row.driverName,
        ubicacion_actual: ubicacionActual,
      },
    });
  });

  // ---------------------------------------------------------------------
  // GET /:id/eco-route — polyline de la ruta sugerida por Routes API
  // para que el driver la visualice durante el viaje (Phase 1 PR-H5).
  //
  // Cierra el loop carrier→driver: el carrier ya veía la ruta antes de
  // aceptar (EcoRouteMapPreview del eco-preview, PR-H4). Post-accept,
  // el driver entra a /app/asignaciones/:id y también debe poder ver
  // esa misma ruta para navegarla con consciencia de huella de carbono.
  //
  // Auth: carrier owner del assignment. Devuelve 404 si no existe, 403
  // si pertenece a otra empresa. Si Routes API no está configurado o
  // falla, devuelve 200 con `polyline_encoded: null` + status code
  // legible — la página del driver sigue funcionando sin el mapa.
  // ---------------------------------------------------------------------
  app.get('/:id/eco-route', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;

    const result = await getAssignmentEcoRoute({
      db: opts.db,
      logger: opts.logger,
      assignmentId,
      empresaId,
      ...(opts.routesProjectId ? { routesProjectId: opts.routesProjectId } : {}),
    });
    if (result.kind === 'not_found') {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (result.kind === 'forbidden') {
      return c.json({ error: 'forbidden', code: 'forbidden_owner_mismatch' }, 403);
    }
    return c.json({
      polyline_encoded: result.data.polylineEncoded,
      distance_km: result.data.distanceKm,
      duration_s: result.data.durationS,
      status: result.data.status,
    });
  });

  // ---------------------------------------------------------------------
  // PATCH /:id/confirmar-recogida — la carga subió al camión.
  //
  // Cierra el paso muerto de la máquina de estados: `asignaciones: asignado →
  // recogido` y `viajes: asignado → en_proceso` estaban MODELADOS desde
  // 2026-06 (columnas `recogido_en` / `evidencia_recogida_url`, tipo de evento
  // `recogida_confirmada`, ocho lectores) y **nadie los escribía**. Resultado:
  // Servicios decía «Por recoger» para un camión en ruta, y el tracking del
  // consignatario no mostraba posición.
  //
  // Auth por DOS vías, resueltas acá y verificadas en el service contra la
  // fila real:
  //   - el conductor asignado a ESTE servicio (mismo criterio que
  //     `driver-position`: por `driverUserId`, no por rol) — es quien está en
  //     el punto de recogida;
  //   - o la oficina del transportista con rol de escritura, como respaldo
  //     para un conductor sin smartphone o sin señal en un patio.
  //
  // NO es requisito para entregar: `asignado → entregado` sigue siendo legal.
  // Bloquear el cierre por un botón olvidado castigaría al conductor en
  // terreno; un dato faltante es mejor que una operación congelada.
  // ---------------------------------------------------------------------
  app.patch(
    '/:id/confirmar-recogida',
    zValidator('json', confirmarRecogidaBodySchema),
    async (c) => {
      const auth = requireCarrierAuth(c);
      if (!auth.ok) {
        return auth.response;
      }
      const assignmentId = c.req.param('id');
      const body = c.req.valid('json');
      const pickedUpAt = body.picked_up_at ? new Date(body.picked_up_at) : undefined;
      const pickedUpAtSource = pickedUpAt ? 'cliente' : 'servidor';

      // Span de negocio + métrica (T7): la recogida abre la ventana de medición
      // de huella; sin rastro propio, un conductor que "no puede confirmar" es
      // invisible en Cloud Trace y el dashboard no sabe cuántas recogidas
      // llegan por geofence vs por tap.
      return await withBusinessSpan(
        {
          name: 'assignments.confirmar_recogida',
          attributes: {
            'booster.assignment_id': assignmentId,
            'booster.recogida.picked_up_at_source': pickedUpAtSource,
          },
        },
        async (span) => {
          // ¿Es el conductor de este servicio? Se resuelve contra la fila, no
          // contra lo que el cliente diga.
          const rows = await opts.db
            .select({ driverUserId: conductorDeAsignacion })
            .from(assignments)
            .where(eq(assignments.id, assignmentId))
            .limit(1);
          const esConductorAsignado = rows[0]?.driverUserId === auth.userContext.user.id;

          // CHEQUEOS_REEMPLAZADOS asignar-api: antes role === dueno|admin|despachador.
          const ctxRecogida = ctxDeUserContext(auth.userContext);
          const esCarrierConEscritura = ctxRecogida !== null && esGestor(ctxRecogida);
          const via = esConductorAsignado ? 'conductor' : 'carrier';

          const result = await confirmarRecogidaViaje({
            db: opts.db,
            logger: opts.logger,
            assignmentId,
            actor: {
              userId: auth.userContext.user.id,
              empresaId: auth.activeMembership.empresa.id,
              esConductorAsignado,
              esCarrierConEscritura,
            },
            pickedUpAt,
          });

          if (!result.ok) {
            setResultAttributes(span, {
              'booster.recogida.via': via,
              'booster.recogida.resultado': result.code,
            });
            const statusCode =
              result.code === 'assignment_not_found'
                ? 404
                : result.code === 'forbidden'
                  ? 403
                  : result.code === 'invalid_picked_up_at'
                    ? 400
                    : 409;
            if (result.code === 'cambio_pendiente') {
              // editar-anular-cargas §6.12: el transportista debe responder antes.
              recogidaBloqueadaCambioCounter.add(1, { via });
            }
            return c.json(
              {
                error: result.code,
                code: result.code,
                ...(result.code === 'invalid_status' && result.currentStatus
                  ? { current_status: result.currentStatus }
                  : {}),
                ...(result.code === 'cambio_pendiente' ? { solicitud_id: result.solicitudId } : {}),
              },
              statusCode,
            );
          }

          recogidasConfirmadasCounter.add(1, {
            via,
            picked_up_at_source: pickedUpAtSource,
            already_picked_up: result.alreadyPickedUp,
          });
          setResultAttributes(span, {
            'booster.recogida.via': via,
            'booster.recogida.resultado': result.alreadyPickedUp ? 'ya_recogida' : 'confirmada',
          });

          return c.json({
            ok: true,
            already_picked_up: result.alreadyPickedUp,
            picked_up_at: result.pickedUpAt.toISOString(),
          });
        },
      );
    },
  );

  // ---------------------------------------------------------------------
  // PATCH /:id/confirmar-entrega — carrier marca la carga como entregada.
  //
  // Es el flujo POD (Proof of Delivery) del transportista. Sirve como
  // fallback cuando el shipper no responde a tiempo. Idempotente.
  //
  // El servicio interno valida que el assignment pertenezca al carrier
  // (assignment.empresa_id === activeMembership.empresa.id) y dispara
  // el mismo lifecycle que el endpoint shipper.
  //
  // Quién puede llamarlo: solo el conductor asignado
  // (assignment.driver_user_id === users.id autenticado). La oficina
  // (dueño, admin, despachador) no cierra la entrega de otro conductor.
  // Si driver_user_id es null, tampoco. El generador sigue cerrando por
  // PATCH /trip-requests-v2/:id/confirmar-recepcion, que no pasa por acá.
  // ---------------------------------------------------------------------
  app.patch('/:id/confirmar-entrega', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    // El body es opcional y los clientes anteriores no lo mandan: sin
    // Content-Type o sin cuerpo se confirma igual (no pasa por zValidator,
    // que rechaza un PATCH sin cuerpo).
    let cuerpo: z.infer<typeof confirmarEntregaBodySchema>;
    try {
      const texto = await c.req.text();
      const parsed = confirmarEntregaBodySchema.safeParse(
        texto.trim() === '' ? undefined : JSON.parse(texto),
      );
      if (!parsed.success) {
        return c.json({ error: 'invalid_body', code: 'invalid_body' }, 400);
      }
      cuerpo = parsed.data;
    } catch (err) {
      opts.logger.warn({ err, assignmentId }, 'confirmar-entrega: cuerpo que no es JSON');
      return c.json({ error: 'invalid_body', code: 'invalid_body' }, 400);
    }

    // Resolver tripId desde assignmentId. El servicio toma tripId como
    // identificador canónico — esto es el shim para que el carrier no
    // necesite saber el tripId directamente (su URL natural es por
    // assignment, no por trip).
    const rows = await opts.db
      .select({
        tripId: assignments.tripId,
        empresaId: assignments.empresaId,
        driverUserId: conductorDeAsignacion,
      })
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    // Doble check de ownership (defensa en profundidad — el servicio
    // también valida). Va antes del conductor: otra empresa sigue
    // recibiendo forbidden_owner_mismatch, no not_assigned_driver.
    if (row.empresaId !== auth.activeMembership.empresa.id) {
      return c.json({ error: 'forbidden_owner_mismatch', code: 'forbidden_owner_mismatch' }, 403);
    }
    // null y cualquier otro users.id se rechazan igual. El rol no abre
    // el permiso: un dueño solo pasa si él es el conductor asignado.
    if (row.driverUserId !== auth.userContext.user.id) {
      return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
    }

    const result = await confirmarEntregaViaje({
      db: opts.db,
      logger: opts.logger,
      tripId: row.tripId,
      source: 'carrier',
      actor: {
        empresaId: auth.activeMembership.empresa.id,
        userId: auth.userContext.user.id,
      },
      config: opts.certConfig ?? {},
      ...(opts.documentClosePolicy ? { documentClosePolicy: opts.documentClosePolicy } : {}),
      posicionCliente: posicionDelTelefono(cuerpo?.posicion),
      receptorNombre: cuerpo?.receptor_nombre ?? null,
    });

    if (!result.ok && result.code === 'cambio_pendiente') {
      recogidaBloqueadaCambioCounter.add(1, { via: 'entrega_carrier' });
    }
    if (!result.ok) {
      const statusCode =
        result.code === 'trip_not_found'
          ? 404
          : result.code === 'forbidden_owner_mismatch'
            ? 403
            : 409;
      return c.json(
        {
          error: result.code,
          code: result.code,
          ...(result.code === 'invalid_status' && result.currentStatus
            ? { current_status: result.currentStatus }
            : {}),
          ...(result.code === 'cambio_pendiente' ? { solicitud_id: result.solicitudId } : {}),
        },
        statusCode,
      );
    }

    return c.json({
      ok: true,
      already_delivered: result.alreadyDelivered,
      delivered_at: result.deliveredAt.toISOString(),
    });
  });

  // ---------------------------------------------------------------------
  // Mensajes cortos hacia quien conduce (`.specs/mensajes-cortos-conductor`).
  //
  // GET  /:id/mensajes-cortos — los últimos del viaje, con su texto. Para el
  //   conductor asignado o quien gestiona la transportista.
  // POST /:id/mensajes-cortos/leidos — el teléfono del conductor avisa cuáles
  //   leyó. Solo el conductor asignado.
  // ---------------------------------------------------------------------
  app.get('/:id/mensajes-cortos', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    // rls-allowlist: el permiso se decide abajo con puedeLeerResultado (conductor asignado o gestor de la empresa dueña).
    const [row] = await opts.db
      .select({ driverUserId: conductorDeAsignacion, empresaId: assignments.empresaId })
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (!puedeLeerResultado(row, auth)) {
      return c.json({ error: 'forbidden', code: 'forbidden' }, 403);
    }
    return c.json({ mensajes: await listarMensajesCortos({ db: opts.db, assignmentId }) });
  });

  app.post(
    '/:id/mensajes-cortos/leidos',
    zValidator('json', marcarMensajesLeidosBodySchema),
    async (c) => {
      const auth = requireCarrierAuth(c);
      if (!auth.ok) {
        return auth.response;
      }
      const assignmentId = c.req.param('id');
      // rls-allowlist: el permiso es por conductor asignado (driverUserId), verificado abajo; no por empresa.
      const [row] = await opts.db
        .select({ driverUserId: conductorDeAsignacion })
        .from(assignments)
        .where(eq(assignments.id, assignmentId))
        .limit(1);
      if (!row) {
        return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
      }
      if (row.driverUserId !== auth.userContext.user.id) {
        return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
      }
      await marcarMensajesLeidos({ db: opts.db, assignmentId, ids: c.req.valid('json').ids });
      return c.json({ ok: true });
    },
  );

  // ---------------------------------------------------------------------
  // POST /:id/llegada — viaje-por-fases §3.3
  //
  // ¿Llegó el camión al destino y está detenido? La PWA del conductor lo
  // consulta en camino para activar «Confirmar entrega». Misma regla y misma
  // posición que la evidencia que se guarda al confirmar. Es POST porque el
  // teléfono manda su última posición en el cuerpo (el reporte se espacia y
  // la pantalla ya conoce el punto siguiente); una coordenada no va en la
  // URL. Solo el conductor asignado. No escribe nada.
  // ---------------------------------------------------------------------
  app.post('/:id/llegada', zValidator('json', llegadaBodySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    return await withBusinessSpan(
      { name: 'assignments.llegada', attributes: { 'booster.assignment_id': assignmentId } },
      async (span) => {
        // rls-allowlist: el permiso es por conductor asignado (driverUserId), verificado abajo; no por empresa.
        const rows = await opts.db
          .select({ tripId: assignments.tripId, driverUserId: conductorDeAsignacion })
          .from(assignments)
          .where(eq(assignments.id, assignmentId))
          .limit(1);
        const row = rows[0];
        if (!row) {
          return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
        }
        if (row.driverUserId !== auth.userContext.user.id) {
          return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
        }
        const { evidencia, detenido } = await resolverEvidenciaEntrega({
          db: opts.db,
          tripId: row.tripId,
          posicionCliente: posicionDelTelefono(c.req.valid('json').posicion),
        });
        // Sin posición o sin destino no hay con qué comprobar la llegada: el
        // botón queda activo y la entrega saldrá declarada sin evidencia.
        const comprobable = evidencia.estado === 'en_destino' || evidencia.estado === 'lejos';
        const puedeConfirmar = !comprobable || (evidencia.estado === 'en_destino' && detenido);
        setResultAttributes(span, {
          'booster.llegada.estado': evidencia.estado,
          'booster.llegada.puede_confirmar': puedeConfirmar,
        });
        llegadasConsultadasCounter.add(1, { estado: evidencia.estado });
        return c.json({
          estado: evidencia.estado,
          distancia_m: evidencia.distanciaM,
          detenido,
          puede_confirmar: puedeConfirmar,
        });
      },
    );
  });

  // ---------------------------------------------------------------------
  // POST /:id/incidents — Phase 4 PR-K6
  //
  // El conductor reporta un incidente operacional durante el viaje
  // (accidente, demora, falla mecánica, problema de carga, otro).
  //
  // Disparado vía:
  //   - Voice command "marcar incidente" / "tengo un problema" (PR-K3
  //     framework existente)
  //   - Botón visual fallback en el assignment-detail
  //
  // Persiste como tripEvent (audit-only), NO bloquea el lifecycle del
  // viaje. La cancelación es un flujo separado.
  //
  // Auth: carrier dueño del assignment Y conductor asignado
  // (driver_user_id === users.id). 401/403 estándar. Sin conductor
  // asignado, 403 not_assigned_driver.
  // ---------------------------------------------------------------------
  const incidentBodySchema = z.object({
    incident_type: z.enum(INCIDENT_TYPES),
    description: z.string().trim().max(1000).optional(),
  });

  // ---------------------------------------------------------------------
  // Foto de la entrega (`.specs/foto-entrega`).
  //
  // POST /:id/evidencia-entrega/foto — multipart `file` (JPEG o PNG, hasta
  //   8 MB). Solo el conductor asignado, con el viaje abierto o hasta 30
  //   minutos después de entregado. Reemplaza la referencia anterior.
  // GET  /:id/evidencia-entrega/foto — la imagen, para el conductor asignado
  //   o quien gestiona la transportista. Pasa por el api: sin URL firmadas.
  // ---------------------------------------------------------------------
  app.post('/:id/evidencia-entrega/foto', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    return await withBusinessSpan(
      {
        name: 'assignments.foto_entrega_subir',
        attributes: { 'booster.assignment_id': assignmentId },
      },
      async (span) => {
        const responder = (
          status: 400 | 403 | 404 | 409 | 413 | 500 | 503,
          body: { error: string; code: string; [k: string]: unknown },
        ) => {
          setResultAttributes(span, { 'booster.foto_entrega.resultado': body.code });
          fotosEntregaCounter.add(1, { resultado: body.code });
          return c.json(body, status);
        };
        // rls-allowlist: el permiso es por conductor asignado (driverUserId), verificado abajo; no por empresa.
        const rows = await opts.db
          .select({
            driverUserId: conductorDeAsignacion,
            status: assignments.status,
            deliveredAt: assignments.deliveredAt,
          })
          .from(assignments)
          .where(eq(assignments.id, assignmentId))
          .limit(1);
        const row = rows[0];
        if (!row) {
          return responder(404, { error: 'assignment_not_found', code: 'assignment_not_found' });
        }
        if (row.driverUserId !== auth.userContext.user.id) {
          return responder(403, { error: 'not_assigned_driver', code: 'not_assigned_driver' });
        }
        if (!ventanaFotoEntregaAbierta(row.status, row.deliveredAt, new Date())) {
          return responder(409, { error: 'entrega_cerrada', code: 'entrega_cerrada' });
        }
        if (!opts.deliveryEvidenceBucket) {
          opts.logger.error({ assignmentId }, 'DELIVERY_EVIDENCE_BUCKET ausente: foto no guardada');
          return responder(503, { error: 'storage_unavailable', code: 'storage_unavailable' });
        }
        const formData = await c.req.formData().catch(() => null);
        const file = formData?.get('file');
        if (!(file instanceof File)) {
          return responder(400, { error: 'file_missing', code: 'file_missing' });
        }
        if (file.size > MAX_FOTO_ENTREGA_BYTES) {
          return responder(413, {
            error: 'file_too_large',
            code: 'file_too_large',
            max_bytes: MAX_FOTO_ENTREGA_BYTES,
          });
        }
        const validado = await validarArchivoSubido(file);
        if (!validado.ok) {
          return responder(validado.status, validado.body);
        }
        if (validado.mime === 'application/pdf') {
          return responder(400, { error: 'mime_not_allowed', code: 'mime_not_allowed' });
        }
        let uri: string;
        try {
          uri = await guardarFotoEntrega({
            bucket: opts.deliveryEvidenceBucket,
            assignmentId,
            buffer: validado.buffer,
            mime: validado.mime,
          });
        } catch (err) {
          opts.logger.error({ err, assignmentId }, 'no se pudo guardar la foto de la entrega');
          return responder(500, { error: 'upload_failed', code: 'upload_failed' });
        }
        await opts.db
          .update(assignments)
          .set({ deliveryEvidenceUrl: uri })
          .where(
            and(
              eq(assignments.id, assignmentId),
              eq(assignments.empresaId, auth.activeMembership.empresa.id),
            ),
          );
        setResultAttributes(span, {
          'booster.foto_entrega.resultado': 'guardada',
          'booster.foto_entrega.bytes': validado.size,
        });
        fotosEntregaCounter.add(1, { resultado: 'guardada' });
        return c.json({ ok: true });
      },
    );
  });

  app.get('/:id/evidencia-entrega/foto', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const row = await cargarResultado(c.req.param('id'));
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (!puedeLeerResultado(row, auth)) {
      return c.json({ error: 'forbidden', code: 'forbidden' }, 403);
    }
    const foto =
      opts.deliveryEvidenceBucket && row.deliveryEvidenceUrl
        ? await leerFotoEntrega({
            bucket: opts.deliveryEvidenceBucket,
            uri: row.deliveryEvidenceUrl,
          })
        : null;
    if (!foto) {
      return c.json({ error: 'foto_not_found', code: 'foto_not_found' }, 404);
    }
    return c.body(new Uint8Array(foto.buffer), 200, {
      'Content-Type': foto.mime,
      'Cache-Control': 'private, no-store',
    });
  });

  // ---------------------------------------------------------------------
  // POST /:id/driver-position — D2: el conductor reporta posición desde el
  // browser. Path complementario al stream de Teltonika cuando el vehículo
  // no tiene device asociado.
  //
  // Auth: el user autenticado debe coincidir con assignment.driverUserId
  // (es decir, el conductor asignado al viaje). No requiere rol específico
  // del activeMembership (un user puede tener rol conductor en empresa X y
  // dueño en empresa Y; lo importante es que es EL driver de este viaje).
  // ---------------------------------------------------------------------
  // Speed/heading fuera de rango (WebView: speed -1 m/s, heading -1) NO
  // rechazan el POST. Un 400 tira la coordenada entera y el tracking se
  // queda en el último ping que sí pasó el Zod (BOO-83ND2C).
  const enRangoONull = (min: number, max: number) =>
    z
      .number()
      .nullable()
      .optional()
      .transform((v) => (v != null && Number.isFinite(v) && v >= min && v <= max ? v : null));

  const driverPositionBodySchema = z.object({
    timestamp_device: z.string().datetime(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy_m: z.number().positive().max(10_000).nullable().optional(),
    speed_kmh: enRangoONull(0, 300),
    heading_deg: enRangoONull(0, 360),
  });

  // ---------------------------------------------------------------------
  // Slot 3, paso 4 — lo que el conductor ve al terminar (solo lectura, D3).
  // `GET /trip-requests-v2/:id` y su descarga están acotados al GENERADOR:
  // el conductor (miembro de la transportista) recibía 404. Estos dos
  // endpoints leen lo mismo con la autorización de `confirmar-recogida`:
  // el conductor asignado o un miembro de la transportista con escritura.
  // Nunca precios. Spec: .specs/conductor-vista-ruta-resultado/.
  // ---------------------------------------------------------------------
  async function cargarResultado(assignmentId: string) {
    const rows = await opts.db
      .select({
        assignmentId: assignments.id,
        assignmentStatus: assignments.status,
        driverUserId: conductorDeAsignacion,
        empresaId: assignments.empresaId,
        pickedUpAt: assignments.pickedUpAt,
        deliveredAt: assignments.deliveredAt,
        deliveryPositionStatus: assignments.deliveryPositionStatus,
        deliveryDistanceM: assignments.deliveryDistanceM,
        deliveryReceiverName: assignments.deliveryReceiverName,
        deliveryEvidenceUrl: assignments.deliveryEvidenceUrl,
        tripId: trips.id,
        trackingCode: trips.trackingCode,
        cargoWeightKg: trips.cargoWeightKg,
        generadorEmpresaId: trips.generadorCargaEmpresaId,
        origenAlta: trips.origenAlta,
        clienteExternoNombre: trips.clienteExternoNombre,
        clienteExternoCorreo: trips.clienteExternoCorreo,
        metricsTripId: tripMetrics.tripId,
        distanceKmEstimated: tripMetrics.distanceKmEstimated,
        distanceKmActual: tripMetrics.distanceKmActual,
        carbonEmissionsKgco2eEstimated: tripMetrics.carbonEmissionsKgco2eEstimated,
        carbonEmissionsKgco2eActual: tripMetrics.carbonEmissionsKgco2eActual,
        precisionMethod: tripMetrics.precisionMethod,
        glecVersion: tripMetrics.glecVersion,
        routeDataSource: tripMetrics.routeDataSource,
        coveragePct: tripMetrics.coveragePct,
        certificationLevel: tripMetrics.certificationLevel,
        certificatePdfUrl: tripMetrics.certificatePdfUrl,
        certificateSha256: tripMetrics.certificateSha256,
        certificateKmsKeyVersion: tripMetrics.certificateKmsKeyVersion,
        certificateIssuedAt: tripMetrics.certificateIssuedAt,
        vehicleId: vehiculoDeAsignacion,
        teltonikaImei: vehicles.teltonikaImei,
        teltonikaImeiEspejo: vehicles.teltonikaImeiEspejo,
      })
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .leftJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
      .leftJoin(vehicles, eq(vehicles.id, vehiculoDeAsignacion))
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    return rows[0];
  }

  function puedeLeerResultado(
    row: { driverUserId: string | null; empresaId: string },
    auth: ReturnType<typeof requireCarrierAuth> & { ok: true },
  ): boolean {
    const esConductorAsignado = row.driverUserId === auth.userContext.user.id;
    // CHEQUEOS_REEMPLAZADOS asignar-api: mismo trío de roles, ahora esGestor.
    const ctxResultado = ctxDeUserContext(auth.userContext);
    const esCarrierConEscritura =
      row.empresaId === auth.activeMembership.empresa.id &&
      ctxResultado !== null &&
      esGestor(ctxResultado);
    return esConductorAsignado || esCarrierConEscritura;
  }

  const toIso = (d: Date | null | undefined): string | null =>
    d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;

  app.get('/:id/resultado', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const row = await cargarResultado(c.req.param('id'));
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (!puedeLeerResultado(row, auth)) {
      return c.json({ error: 'forbidden', code: 'forbidden' }, 403);
    }
    const verifyBase = opts.certConfig?.verifyBaseUrl ?? 'https://api.boosterchile.com';
    const certificado =
      row.certificateIssuedAt && row.certificatePdfUrl
        ? {
            issued_at: toIso(row.certificateIssuedAt),
            sha256: row.certificateSha256,
            verify_url: `${verifyBase}/certificates/${row.trackingCode}/verify`,
          }
        : null;
    // Cobertura 0 no es «no llegó ningún punto». Se explica solo en ese caso:
    // con cobertura > 0 el porcentaje ya dice lo que midió la fuente del vehículo.
    const coverageNum = row.coveragePct != null ? Number(row.coveragePct) : null;
    const vehicle =
      row.vehicleId != null
        ? {
            id: row.vehicleId,
            teltonikaImei: row.teltonikaImei ?? null,
            teltonikaImeiEspejo: row.teltonikaImeiEspejo ?? null,
          }
        : null;
    const cobertura =
      row.metricsTripId && vehicle && coverageNum != null && coverageNum <= 0
        ? await explicarCoberturaCero({
            db: opts.db,
            assignmentId: row.assignmentId,
            vehicle,
            desde: row.pickedUpAt,
            hasta: row.deliveredAt,
            coveragePct: coverageNum,
          })
        : null;
    if (cobertura?.motivo) {
      opts.logger.info(
        {
          assignmentId: row.assignmentId,
          tripId: row.tripId,
          motivo: cobertura.motivo,
          fuente: cobertura.fuente,
          puntosTelefono: cobertura.puntos_telefono,
          puntosEnTramo: cobertura.puntos_en_tramo,
        },
        'cobertura cero explicada al conductor',
      );
    }
    return c.json({
      assignment: {
        id: row.assignmentId,
        status: row.assignmentStatus,
        picked_up_at: toIso(row.pickedUpAt),
        delivered_at: toIso(row.deliveredAt),
        evidencia_entrega: evidenciaEntregaPublica(row),
      },
      trip: { id: row.tripId, tracking_code: row.trackingCode },
      metrics: row.metricsTripId
        ? serializeTripMetrics(row, { pesoDeclaradoKg: row.cargoWeightKg })
        : null,
      cobertura,
      certificate: certificado,
      viaje_propio: await viajePropioDe(row),
    });
  });

  /**
   * Viaje propio (`.specs/frente2-cierre` §3.3): a quién es y la huella del mes
   * para ese cliente, por presentación. Null en un servicio del marketplace.
   */
  async function viajePropioDe(row: {
    origenAlta: string;
    empresaId: string;
    generadorEmpresaId: string | null;
    clienteExternoNombre: string | null;
    clienteExternoCorreo: string | null;
  }) {
    if (row.origenAlta !== 'propio_transportista') {
      return null;
    }
    let clienteNombre = row.clienteExternoNombre;
    if (!clienteNombre && row.generadorEmpresaId) {
      const [gen] = await opts.db
        .select({ legalName: empresasTable.legalName })
        .from(empresasTable)
        .where(eq(empresasTable.id, row.generadorEmpresaId))
        .limit(1);
      clienteNombre = gen?.legalName ?? null;
    }
    const totalMes = await resumenCertificados({
      db: opts.db,
      transportistaEmpresaId: row.empresaId,
      mesDe: new Date(),
      ...(row.generadorEmpresaId
        ? { empresaId: row.generadorEmpresaId }
        : { clienteExternoNombre: row.clienteExternoNombre ?? undefined }),
    });
    return {
      cliente_nombre: clienteNombre,
      cliente_correo: row.generadorEmpresaId ? null : row.clienteExternoCorreo,
      total_mes_cliente: {
        certificados: totalMes.certificados,
        por_presentacion: totalMes.por_presentacion,
      },
    };
  }

  // ---------------------------------------------------------------------
  // POST /assignments/:id/certificate/enviar-cliente — el gestor de la
  // transportista envía por correo el certificado de un viaje propio a su
  // cliente externo (`.specs/frente2-cierre` D2). El correo lleva un enlace
  // firmado al PDF (7 días, el máximo de GCS) y el de verificación pública:
  // el proveedor no admite adjuntos.
  // ---------------------------------------------------------------------
  app.post('/:id/certificate/enviar-cliente', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    if (!opts.certConfig?.certificatesBucket || !opts.emailSender) {
      return c.json({ error: 'envio_no_disponible', code: 'envio_no_disponible' }, 503);
    }
    const row = await cargarResultado(c.req.param('id'));
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    const ctxEnvio = ctxDeUserContext(auth.userContext);
    if (row.empresaId !== auth.activeMembership.empresa.id || !ctxEnvio || !esGestor(ctxEnvio)) {
      return c.json({ error: 'forbidden', code: 'forbidden' }, 403);
    }
    if (row.origenAlta !== 'propio_transportista' || row.generadorEmpresaId) {
      return c.json({ error: 'no_es_cliente_externo', code: 'no_es_cliente_externo' }, 409);
    }
    if (!row.clienteExternoCorreo) {
      return c.json({ error: 'sin_correo_cliente', code: 'sin_correo_cliente' }, 409);
    }
    if (!row.certificateIssuedAt || !row.certificatePdfUrl) {
      return c.json({ error: 'certificate_not_issued', code: 'certificate_not_issued' }, 404);
    }
    const bucket = opts.certConfig.certificatesBucket;
    const sender = opts.emailSender;
    const correo = row.clienteExternoCorreo;
    const verifyBase = opts.certConfig.verifyBaseUrl ?? 'https://api.boosterchile.com';
    const resultado = await withBusinessSpan(
      { name: 'certificado.enviar_cliente', attributes: { 'booster.trip_id': row.tripId } },
      async (span) => {
        const enlacePdf = await generarSignedUrlPdf({
          bucket,
          empresaId: row.empresaId,
          trackingCode: row.trackingCode,
          version: versionDePdf(row.certificatePdfUrl ?? ''),
          ttlSeconds: ENLACE_CLIENTE_SEGUNDOS,
        });
        const verifyUrl = `${verifyBase}/certificates/${row.trackingCode}/verify`;
        const nombre = row.clienteExternoNombre ?? 'cliente';
        const envio = await sender.send({
          to: correo,
          subject: `Certificado de huella de carbono del viaje ${row.trackingCode}`,
          text: [
            `Hola, ${nombre}:`,
            '',
            `Te enviamos el certificado de huella de carbono del viaje ${row.trackingCode}.`,
            '',
            `Descárgalo aquí (el enlace vence en 7 días): ${enlacePdf}`,
            `Verifica su firma aquí: ${verifyUrl}`,
            '',
            'Booster',
          ].join('\n'),
        });
        setResultAttributes(span, { 'booster.certificado.enviado': envio.enviado });
        return envio;
      },
    );
    certificadoEnviadoClienteCounter.add(1, { enviado: String(resultado.enviado) });
    if (!resultado.enviado) {
      opts.logger.error(
        { tripId: row.tripId, motivo: resultado.motivo },
        'certificado no enviado al cliente externo',
      );
      return c.json({ error: 'envio_fallido', code: 'envio_fallido' }, 502);
    }
    return c.json({ enviado: true, correo });
  });

  app.get('/:id/certificate/download', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    if (!opts.certConfig?.certificatesBucket) {
      return c.json({ error: 'certificates_disabled', code: 'certificates_disabled' }, 503);
    }
    const row = await cargarResultado(c.req.param('id'));
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (!puedeLeerResultado(row, auth)) {
      return c.json({ error: 'forbidden', code: 'forbidden' }, 403);
    }
    // Sin titular no hay certificado (emitirCertificadoViaje lo salta con
    // `no_shipper`) ni ruta de objeto donde buscarlo. La titular es el
    // generador o, en un viaje propio con cliente externo, la transportista
    // (`.specs/frente2-cierre` D2).
    const titularId = titularCertificado(
      { generadorCargaEmpresaId: row.generadorEmpresaId, origenAlta: row.origenAlta },
      row.empresaId,
    );
    if (!row.certificateIssuedAt || !row.certificatePdfUrl || !titularId) {
      return c.json(
        {
          error: 'certificate_not_issued',
          code: 'certificate_not_issued',
          message: 'El certificado todavía no fue emitido. Espera unos segundos y reintenta.',
        },
        404,
      );
    }
    // Misma ruta de objeto que la emisión: el PDF vive bajo la titular.
    const downloadUrl = await generarSignedUrlPdf({
      bucket: opts.certConfig.certificatesBucket,
      empresaId: titularId,
      trackingCode: row.trackingCode,
      // La versión vigente: la URI guardada es la de su PDF (reemision-certificado).
      version: versionDePdf(row.certificatePdfUrl),
      ttlSeconds: 300,
    });
    return c.json({
      download_url: downloadUrl,
      expires_in_seconds: 300,
      tracking_code: row.trackingCode,
    });
  });

  app.post('/:id/driver-position', zValidator('json', driverPositionBodySchema), async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    const assignmentId = c.req.param('id');
    const body = c.req.valid('json');

    // Verificar que el assignment existe y el user es el driver asignado.
    // El join trae el origen geocodificado del viaje (T4) para el geofence (T8).
    // rls-allowlist: scope por driverUserId, no empresa — el endpoint es del driver
    const [assignment] = await opts.db
      .select({
        id: assignments.id,
        driverUserId: conductorDeAsignacion,
        vehicleId: vehiculoDeAsignacion,
        status: assignments.status,
        originLatitude: trips.originLatitude,
        originLongitude: trips.originLongitude,
      })
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    if (!assignment) {
      return c.json({ error: 'assignment_not_found' }, 404);
    }
    if (assignment.driverUserId !== userContext.user.id) {
      return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
    }
    // Solo aceptamos posiciones durante el viaje activo (no si ya terminó).
    if (assignment.status !== 'asignado' && assignment.status !== 'recogido') {
      return c.json({ error: 'assignment_not_active', code: 'assignment_not_active' }, 409);
    }
    if (assignment.vehicleId == null) {
      return c.json({ error: 'ruta_sin_vehiculo', code: 'ruta_sin_vehiculo' }, 409);
    }

    await opts.db.insert(posicionesMovilConductor).values({
      assignmentId,
      vehicleId: assignment.vehicleId,
      userId: userContext.user.id,
      timestampDevice: new Date(body.timestamp_device),
      latitude: body.latitude.toString(),
      longitude: body.longitude.toString(),
      accuracyM: body.accuracy_m != null ? body.accuracy_m.toString() : null,
      speedKmh: body.speed_kmh != null ? body.speed_kmh.toString() : null,
      headingDeg: body.heading_deg != null ? Math.round(body.heading_deg) : null,
      source: 'browser',
    });

    // T9: veredicto del geofence del origen, evaluado acá (un solo haversine,
    // en el API) para que la PWA sugiera "confirmar recogida". Origen NULL
    // (viaje sin geocodificar) → `sin_origen`: respuesta válida, no error.
    const origen =
      assignment.originLatitude != null && assignment.originLongitude != null
        ? {
            lat: Number.parseFloat(assignment.originLatitude),
            lng: Number.parseFloat(assignment.originLongitude),
          }
        : null;
    const geofence = evaluarGeofenceOrigen({
      pos: { lat: body.latitude, lng: body.longitude },
      origen,
      radioM: opts.geofenceRadiusM,
    });

    // T10-23: evaluación de congestión fire-and-forget. Nunca bloquea ni hace
    // fallar el reporte de posición; un error queda logueado, no tragado.
    if (opts.ecoRouting && assignment.status === 'recogido') {
      evaluarEcoRoutingAsignacion({
        db: opts.db,
        logger: opts.logger,
        assignmentId,
        routesProjectId: opts.routesProjectId,
        deps: opts.ecoRouting,
      }).catch((err: unknown) => {
        opts.logger.error({ err, assignmentId }, 'eco-routing: la evaluación falló');
      });
    }

    return c.json({
      ok: true,
      geofence: {
        estado: geofence.estado,
        distancia_m: 'distanciaM' in geofence ? Math.round(geofence.distanciaM) : null,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // T10-23 — sugerencias de eco-routing del conductor asignado.
  // ---------------------------------------------------------------------------
  const sugerenciaParamsSchema = z.object({ id: z.string().uuid(), sid: z.string().uuid() });
  const respuestaSugerenciaBodySchema = z.object({ respuesta: z.enum(['aceptada', 'rechazada']) });

  app.get('/:id/sugerencias-ruta/activa', async (c) => {
    const userContext = c.get('userContext');
    if (!userContext) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    const sugerencia = await obtenerSugerenciaRutaActiva({
      db: opts.db,
      assignmentId: c.req.param('id'),
      userId: userContext.user.id,
      nowMs: Date.now(),
    });
    return c.json({
      sugerencia: sugerencia
        ? {
            id: sugerencia.id,
            motivo: sugerencia.motivo,
            polyline_alternativa: sugerencia.polylineAlternativa,
            ahorro_segundos: sugerencia.ahorroSegundos,
            ahorro_kgco2e: sugerencia.ahorroKgco2e,
            detectada_en: sugerencia.detectadaEn.toISOString(),
            texto: sugerencia.texto,
          }
        : null,
    });
  });

  app.post(
    '/:id/sugerencias-ruta/:sid/respuesta',
    zValidator('param', sugerenciaParamsSchema),
    zValidator('json', respuestaSugerenciaBodySchema),
    async (c) => {
      const userContext = c.get('userContext');
      if (!userContext) {
        return c.json({ error: 'unauthorized' }, 401);
      }
      const { id, sid } = c.req.valid('param');
      const resultado = await registrarRespuestaSugerenciaRuta({
        db: opts.db,
        assignmentId: id,
        sugerenciaId: sid,
        userId: userContext.user.id,
        respuesta: c.req.valid('json').respuesta,
        nowMs: Date.now(),
      });
      switch (resultado) {
        case 'ok':
          return c.json({ ok: true });
        case 'not_found':
          return c.json({ error: 'sugerencia_not_found', code: 'sugerencia_not_found' }, 404);
        case 'forbidden':
          return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
        case 'ya_respondida':
          return c.json(
            { error: 'sugerencia_ya_respondida', code: 'sugerencia_ya_respondida' },
            409,
          );
      }
    },
  );

  app.post('/:id/incidents', zValidator('json', incidentBodySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    const body = c.req.valid('json');

    const rows = await opts.db
      .select({
        empresaId: assignments.empresaId,
        driverUserId: conductorDeAsignacion,
      })
      .from(assignments)
      .where(eq(assignments.id, assignmentId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (row.empresaId !== auth.activeMembership.empresa.id) {
      return c.json({ error: 'forbidden_owner_mismatch', code: 'forbidden_owner_mismatch' }, 403);
    }
    // Misma regla que confirmar-entrega: solo el conductor asignado.
    if (row.driverUserId !== auth.userContext.user.id) {
      return c.json({ error: 'not_assigned_driver', code: 'not_assigned_driver' }, 403);
    }

    const result = await reportarIncidente({
      db: opts.db,
      logger: opts.logger,
      assignmentId,
      input: {
        incidentType: body.incident_type,
        ...(body.description ? { description: body.description } : {}),
        actor: {
          empresaId: auth.activeMembership.empresa.id,
          userId: auth.userContext.user.id,
        },
      },
    });

    if (!result.ok) {
      const statusCode = result.code === 'assignment_not_found' ? 404 : 403;
      return c.json({ error: result.code, code: result.code }, statusCode);
    }

    return c.json(
      {
        ok: true,
        trip_event_id: result.tripEventId,
        recorded_at: result.recordedAt.toISOString(),
      },
      201,
    );
  });

  // ---------------------------------------------------------------------
  // GET /:id/behavior-score — Phase 2 PR-I4
  //
  // Devuelve el behavior score persistido en metricas_viaje del trip
  // asociado al assignment. El score se calcula post-entrega
  // (calcular-score-conduccion-viaje.ts) consumiendo eventos de
  // eventos_conduccion_verde.
  //
  // Estados:
  //   - score persistido (numérico) → 200 con shape completo
  //   - score NULL (trip sin Teltonika o no entregado todavía) → 200
  //     con score: null + status: 'no_disponible' para que la UI
  //     muestre estado apropiado sin tirar 404
  //   - assignment no existe / no es del carrier → 404 / 403
  // ---------------------------------------------------------------------
  app.get('/:id/behavior-score', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;

    const [row] = await opts.db
      .select({
        assignmentEmpresaId: assignments.empresaId,
        tripId: assignments.tripId,
        score: tripMetrics.behaviorScore,
        nivel: tripMetrics.behaviorScoreNivel,
        breakdown: tripMetrics.behaviorScoreBreakdown,
        calculatedAt: tripMetrics.calculatedAt,
      })
      .from(assignments)
      .leftJoin(tripMetrics, viajeDeLaAsignacion(tripMetrics.tripId))
      .where(and(eq(assignments.id, assignmentId), asignacionVigente))
      .limit(1);

    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (row.assignmentEmpresaId !== empresaId) {
      return c.json({ error: 'forbidden', code: 'assignment_forbidden' }, 403);
    }

    if (row.score === null || row.score === undefined) {
      return c.json({
        trip_id: row.tripId,
        score: null,
        nivel: null,
        breakdown: null,
        status: 'no_disponible',
        // Razón probable para la UI: cliente sin Teltonika activo, o
        // trip todavía no entregado. La UI muestra "Activa Teltonika
        // para ver behavior score" según el tier del transportista.
        reason: 'sin_eventos_o_sin_telemetria',
      });
    }

    return c.json({
      trip_id: row.tripId,
      score: Number(row.score),
      nivel: row.nivel,
      breakdown: row.breakdown,
      calculated_at: row.calculatedAt,
      status: 'disponible',
    });
  });

  // ---------------------------------------------------------------------
  // GET /:id/coaching — Phase 3 PR-J2
  //
  // Devuelve el mensaje de coaching IA persistido en metricas_viaje
  // del trip. Generado post-entrega por generar-coaching-viaje.ts a
  // partir del behavior score breakdown (PR-I4) usando Gemini API o
  // fallback de plantilla determinística.
  // ---------------------------------------------------------------------
  app.get('/:id/coaching', async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;

    const [row] = await opts.db
      .select({
        assignmentEmpresaId: assignments.empresaId,
        tripId: assignments.tripId,
        mensaje: tripMetrics.coachingMensaje,
        foco: tripMetrics.coachingFoco,
        fuente: tripMetrics.coachingFuente,
        modelo: tripMetrics.coachingModelo,
        generadoEn: tripMetrics.coachingGeneradoEn,
      })
      .from(assignments)
      .leftJoin(tripMetrics, viajeDeLaAsignacion(tripMetrics.tripId))
      .where(and(eq(assignments.id, assignmentId), asignacionVigente))
      .limit(1);

    if (!row) {
      return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
    }
    if (row.assignmentEmpresaId !== empresaId) {
      return c.json({ error: 'forbidden', code: 'assignment_forbidden' }, 403);
    }

    if (!row.mensaje) {
      return c.json({
        trip_id: row.tripId,
        message: null,
        focus: null,
        source: null,
        status: 'no_disponible',
        reason: 'sin_score_o_no_entregado',
      });
    }

    return c.json({
      trip_id: row.tripId,
      message: row.mensaje,
      focus: row.foco,
      source: row.fuente, // 'gemini' | 'plantilla'
      model: row.modelo,
      generated_at: row.generadoEn,
      status: 'disponible',
    });
  });

  // ---------------------------------------------------------------------
  // POST /:id/asignar-conductor — Carrier asigna un conductor específico
  // al assignment. Cierra el gap dejado por accept-offer (que crea el
  // assignment con driver_user_id=NULL) y habilita el flujo del driver
  // (driver-position, dashboard del conductor) que valida driver_user_id ===
  // userContext.user.id.
  //
  // Auth: carrier owner del assignment. Rol requerido: dueno, admin,
  // despachador (no operador genérico — esto es decisión de operación).
  //
  // Body: { driver_user_id: UUID, vehiculo_id?: UUID }
  // `vehiculo_id` es el camión de la flota. Ausente → se conserva el de la oferta.
  // ---------------------------------------------------------------------
  const asignarConductorBodySchema = z.object({
    driver_user_id: z.string().uuid(),
    vehiculo_id: z.string().uuid().optional(),
  });

  app.post('/:id/asignar-conductor', zValidator('json', asignarConductorBodySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    // CHEQUEOS_REEMPLAZADOS asignar-api: antes allowedRoles dueno|admin|despachador.
    const role = auth.activeMembership.membership.role;
    const ctxAsignar = ctxDeUserContext(auth.userContext);
    if (!ctxAsignar || !puedeAsignarViaje(ctxAsignar)) {
      return c.json({ error: 'forbidden_role', code: 'forbidden_role', role }, 403);
    }

    const assignmentId = c.req.param('id');
    const { driver_user_id, vehiculo_id } = c.req.valid('json');

    try {
      const result = await asignarConductorAAssignment({
        db: opts.db,
        logger: opts.logger,
        assignmentId,
        driverUserId: driver_user_id,
        ...(vehiculo_id ? { vehiculoId: vehiculo_id } : {}),
        empresaId: auth.activeMembership.empresa.id,
        actingUserId: auth.userContext.user.id,
      });
      return c.json({
        ok: true,
        assignment_id: result.assignmentId,
        previous_driver_user_id: result.previousDriverUserId,
        new_driver_user_id: result.newDriverUserId,
        driver_name: result.driverName,
        driver_pending: result.driverPending,
        previous_vehicle_id: result.previousVehicleId,
        new_vehicle_id: result.newVehicleId,
      });
    } catch (err) {
      if (err instanceof AssignmentNotFoundError) {
        return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
      }
      if (err instanceof AssignmentNotOwnedError) {
        return c.json({ error: 'forbidden_owner_mismatch', code: 'forbidden_owner_mismatch' }, 403);
      }
      if (err instanceof AssignmentNotMutableError) {
        return c.json(
          {
            error: 'assignment_not_mutable',
            code: 'assignment_not_mutable',
            status: err.status,
          },
          409,
        );
      }
      if (err instanceof DriverNotInCarrierError) {
        return c.json({ error: 'driver_not_in_carrier', code: 'driver_not_in_carrier' }, 400);
      }
      if (err instanceof VehicleNotAssignableError) {
        return c.json(
          {
            error: 'vehicle_not_assignable',
            code: 'vehicle_not_assignable',
            reason: err.reason,
          },
          400,
        );
      }
      opts.logger.error({ err, assignmentId }, 'asignar-conductor failed');
      return c.json({ error: 'internal_server_error' }, 500);
    }
  });

  // ---------------------------------------------------------------------
  // POST /:id/solicitudes-cambio/:sid/aceptar y /rechazar — el transportista
  // responde un cambio que propuso el generador (editar-anular-cargas §6.9–10).
  // `requireCarrierAuth` no mira el rol: el chequeo de capacidad es obligatorio.
  // ---------------------------------------------------------------------
  app.post(
    '/:id/solicitudes-cambio/:sid/aceptar',
    zValidator('param', idsSolicitudSchema, idsSolicitudInvalidos),
    async (c) => {
      const auth = requireCarrierAuth(c);
      if (!auth.ok) {
        return auth.response;
      }
      const sinPermiso = denegarResponderCambioCarga(c, auth.userContext);
      if (sinPermiso) {
        return sinPermiso;
      }
      const { id: assignmentId, sid: solicitudId } = c.req.valid('param');
      const r = await withBusinessSpan(
        {
          name: 'asignaciones.solicitud_cambio.aceptar',
          attributes: {
            'booster.assignment_id': assignmentId,
            'booster.solicitud_id': solicitudId,
          },
        },
        async (span) => {
          const res = await aceptarSolicitudCambio(
            { db: opts.db, logger: opts.logger },
            {
              assignmentId,
              empresaId: auth.activeMembership.empresa.id,
              userId: auth.userContext.user.id,
              solicitudId,
            },
          );
          const resultado = res.ok ? 'aceptada' : res.code;
          setResultAttributes(span, { 'booster.outcome': resultado });
          solicitudCambioCounter.add(1, {
            resultado,
            comercial: res.ok ? cambiaComercial(res.campos) : false,
          });
          return res;
        },
      );
      if (!r.ok) {
        switch (r.code) {
          case 'assignment_not_found':
          case 'solicitud_not_found':
            return c.json({ error: r.code, code: r.code }, 404);
          case 'solicitud_no_vigente':
            return c.json({ error: r.code, code: r.code }, 409);
          case 'solicitud_invalidada':
            return c.json({ error: r.code, code: r.code, motivo: r.motivo }, 409);
          case 'excede_capacidad_vehiculo':
            return c.json(
              { error: r.code, code: r.code, capacidad_kg: r.capacidadKg, peso_kg: r.pesoKg },
              422,
            );
          case 'contrato_programado_no_habilitado':
            return c.json({ error: r.code, code: r.code }, 422);
        }
      }

      // Post-commit: huella estimada y avisos. Ninguno revierte la aceptación;
      // cada fallo queda logueado.
      const { aviso } = r;
      if (cambiaHuella(r.campos)) {
        try {
          await calcularMetricasEstimadas({
            db: opts.db,
            logger: opts.logger,
            tripId: aviso.tripId,
            vehicleId: r.vehicleId,
            routesProjectId: opts.routesProjectId,
          });
          // Si la carga viaja con otras, la estimación es la de su ruta: se
          // vuelve a repartir con el dato nuevo (huella-consolidada §3.9).
          const compartida = await rutaCompartidaDelViaje(opts.db, aviso.tripId);
          if (compartida && !compartida.cerrada) {
            await estimarHuellaDeRuta({
              db: opts.db,
              logger: opts.logger,
              rutaId: compartida.rutaId,
              routesProjectId: opts.routesProjectId,
            });
          }
        } catch (err) {
          opts.logger.error({ err, tripId: aviso.tripId }, 'recalcular huella tras cambio falló');
        }
      }
      try {
        await notifyCambioCarga(
          { db: opts.db, logger: opts.logger },
          { tripId: aviso.tripId, asignacion: aviso.asignacion, evento: 'cambio_aceptado' },
        );
      } catch (err) {
        opts.logger.error({ err, tripId: aviso.tripId }, 'avisar cambio aceptado falló');
      }
      return c.json({ ok: true, solicitud_id: solicitudId, campos: r.campos });
    },
  );

  app.post(
    '/:id/solicitudes-cambio/:sid/rechazar',
    zValidator('param', idsSolicitudSchema, idsSolicitudInvalidos),
    zValidator('json', rechazarCambioBodySchema),
    async (c) => {
      const auth = requireCarrierAuth(c);
      if (!auth.ok) {
        return auth.response;
      }
      const sinPermiso = denegarResponderCambioCarga(c, auth.userContext);
      if (sinPermiso) {
        return sinPermiso;
      }
      const { id: assignmentId, sid: solicitudId } = c.req.valid('param');
      const { reason } = c.req.valid('json');
      const r = await withBusinessSpan(
        {
          name: 'asignaciones.solicitud_cambio.rechazar',
          attributes: {
            'booster.assignment_id': assignmentId,
            'booster.solicitud_id': solicitudId,
          },
        },
        async (span) => {
          const res = await rechazarSolicitudCambio(
            { db: opts.db, logger: opts.logger },
            {
              assignmentId,
              empresaId: auth.activeMembership.empresa.id,
              userId: auth.userContext.user.id,
              solicitudId,
              ...(reason ? { reason } : {}),
            },
          );
          const resultado = res.ok ? 'rechazada' : res.code;
          setResultAttributes(span, { 'booster.outcome': resultado });
          solicitudCambioCounter.add(1, { resultado, comercial: false });
          return res;
        },
      );
      if (!r.ok) {
        return c.json(
          { error: r.code, code: r.code },
          r.code === 'solicitud_no_vigente' ? 409 : 404,
        );
      }
      try {
        await notifyCambioCarga(
          { db: opts.db, logger: opts.logger },
          { tripId: r.aviso.tripId, asignacion: r.aviso.asignacion, evento: 'cambio_rechazado' },
        );
      } catch (err) {
        opts.logger.error({ err, tripId: r.aviso.tripId }, 'avisar cambio rechazado falló');
      }
      return c.json({ ok: true, solicitud_id: solicitudId });
    },
  );

  // ---------------------------------------------------------------------
  // GET /:id/traza — recorrido real de la CARGA sobre la ruta esperada.
  //
  // Capa 2 (versión literal por-carga): ventana derivada (viaje.recogida →
  // asignacion.entregado_en), traza real downsampleada + ruta esperada
  // (eco_route_polyline_encoded) + resumen (real vs esperada, cobertura,
  // CAN). Scaffold forward-looking: hoy sin cargas entregadas con telemetría
  // devuelve traza vacía pero mostrable. Ver `.specs/vehiculo-traza-historial/`.
  // ---------------------------------------------------------------------
  app.get('/:id/traza', zValidator('query', trazaCargaQuerySchema), async (c) => {
    const auth = requireCarrierAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const assignmentId = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;
    const { maxPuntos } = c.req.valid('query');

    return await withBusinessSpan(
      {
        name: 'assignments.traza',
        attributes: {
          'booster.assignment_id': assignmentId,
          'booster.traza.max_puntos': maxPuntos,
        },
      },
      async (span) => {
        const result = await obtenerTrazaCarga({
          db: opts.db,
          logger: opts.logger,
          assignmentId,
          empresaId,
          maxPuntos,
          now: new Date(),
        });
        if (result.kind === 'not_found') {
          return c.json({ error: 'assignment_not_found', code: 'assignment_not_found' }, 404);
        }
        const d = result.data;
        trazaCargaConsultasCounter.add(1, {
          con_can: d.resumen.litrosConsumidos !== null,
          con_ruta: d.rutaEsperadaPolyline !== null,
        });
        setResultAttributes(span, {
          'booster.traza.puntos_total': d.puntosTotal,
          'booster.traza.puntos_devueltos': d.puntos.length,
        });
        return c.json({
          assignment_id: d.assignmentId,
          trip_id: d.tripId,
          plate: d.plate,
          desde: d.desde,
          hasta: d.hasta,
          delivered: d.delivered,
          puntos: d.puntos.map((p) => ({
            t: new Date(p.tMs).toISOString(),
            lat: p.lat,
            lng: p.lng,
          })),
          puntos_total: d.puntosTotal,
          puntos_devueltos: d.puntos.length,
          ruta_esperada_polyline: d.rutaEsperadaPolyline,
          resumen: {
            distancia_real_km: d.resumen.distanciaRealKm,
            distancia_esperada_km: d.resumen.distanciaEsperadaKm,
            duracion_min: d.resumen.duracionMin,
            cobertura_pct: d.resumen.coberturaPct,
            litros_consumidos: d.resumen.litrosConsumidos,
            km_can: d.resumen.kmCan,
          },
        });
      },
    );
  });

  return app;
}
