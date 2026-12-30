import { buildRedisTlsOptions, resolverAlmacenEfimero } from '@booster-ai/config';
import { type Logger, createLogger } from '@booster-ai/logger';
import { BigQuery } from '@google-cloud/bigquery';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import Redis from 'ioredis';
import type pg from 'pg';
import { config } from './config.js';
import type { Db } from './db/client.js';
import { createAuthMiddleware } from './middleware/auth.js';
import {
  DEFAULT_MAX_BODY_BYTES,
  MULTIPART_ENVELOPE_BYTES,
  createBodyLimitMiddleware,
} from './middleware/body-limit.js';
import { createFirebaseAuthMiddleware } from './middleware/firebase-auth.js';
import { createImpersonationWriteGuardMiddleware } from './middleware/impersonation-write-guard.js';
import { createRateLimitImpersonateMiddleware } from './middleware/rate-limit-impersonate.js';
import { createRateLimitPinMiddleware } from './middleware/rate-limit-pin.js';
import { createRateLimitPublicTrackingMiddleware } from './middleware/rate-limit-public-tracking.js';
import { createRateLimitSignupMiddleware } from './middleware/rate-limit-signup.js';
import { createRateLimitTransportDocumentsMiddleware } from './middleware/rate-limit-transport-documents.js';
import { skipOnboardingAdmin } from './middleware/skip-onboarding-admin.js';
import { skipPublicVerify } from './middleware/skip-public-verify.js';
import { createUserContextMiddleware } from './middleware/user-context.js';
import { crearGuardiaVisibilidadTransportista } from './middleware/visibilidad-transportista.js';
import { createAdminBackfillDistanciaRoutes } from './routes/admin-backfill-distancia.js';
import { createAdminCobraHoyRoutes } from './routes/admin-cobra-hoy.js';
import { createAdminCombustibleRoutes } from './routes/admin-combustible.js';
import { createAdminConfiguracionComercialRoutes } from './routes/admin-configuracion-comercial.js';
import { createAdminDesistimientosRoutes } from './routes/admin-desistimientos.js';
import { createAdminDispositivosPlataformaRoutes } from './routes/admin-dispositivos-plataforma.js';
import { createAdminDispositivosRoutes } from './routes/admin-dispositivos.js';
import { createAdminEmpresaMiembrosRoutes } from './routes/admin-empresa-miembros.js';
import { createAdminFlotaPlataformaRoutes } from './routes/admin-flota-plataforma.js';
import { createAdminIndicadoresRoutes } from './routes/admin-indicadores.js';
import { createAdminJobsRoutes } from './routes/admin-jobs.js';
import { createAdminMandatoCobroRoutes } from './routes/admin-mandato-cobro.js';
import { createAdminMatchingBacktestRoutes } from './routes/admin-matching-backtest.js';
import { createAdminObservabilityRoutes } from './routes/admin-observability.js';
import { createAdminObservatorioRoutes } from './routes/admin-observatorio.js';
import { createAdminPendientesRoutes } from './routes/admin-pendientes.js';
import { createAdminPersonalBoosterRoutes } from './routes/admin-personal-booster.js';
import { createAdminRestablecerClaveRoutes } from './routes/admin-restablecer-clave.js';
import { createAdminSignupRequestsRoutes } from './routes/admin-signup-requests.js';
import { createAdminSolicitudesBoosterRoutes } from './routes/admin-solicitudes-booster.js';
import { createAdminStakeholderOrgsRoutes } from './routes/admin-stakeholder-orgs.js';
import { createAssignmentsRoutes } from './routes/assignments.js';
import {
  LIMITES_CODIGO_NUEVO,
  createAuthActivarCodigoNuevoRoutes,
} from './routes/auth-activar-codigo-nuevo.js';
import { createAuthActivarRoutes } from './routes/auth-activar.js';
import { createDriverAuthRoutes } from './routes/auth-driver.js';
import { createAuthImpersonateRoutes } from './routes/auth-impersonate.js';
import { createAuthInvitarCuentaRoutes } from './routes/auth-invitar-cuenta.js';
import {
  LIMITES_CODIGO_RECUPERACION,
  createAuthRestablecerClaveCodigoRoutes,
} from './routes/auth-restablecer-clave-codigo.js';
import { createAuthRestablecerClaveRoutes } from './routes/auth-restablecer-clave.js';
import { createAuthUniversalRoutes } from './routes/auth-universal.js';
import { createBoosterFleetRoutes } from './routes/booster-fleet.js';
import { createCertificatesRoutes } from './routes/certificates.js';
import { createChatRoutes } from './routes/chat.js';
import { createCobraHoyAssignmentsRoutes, createCobraHoyMeRoutes } from './routes/cobra-hoy.js';
import { createConductoresRoutes } from './routes/conductores.js';
import { createCumplimientoRoutes, createDocumentosRoutes } from './routes/documentos.js';
import { createEmpresaRoutes } from './routes/empresas.js';
import { createFeatureFlagsRoutes } from './routes/feature-flags.js';
import { createHealthSignupFlowRouter } from './routes/health-signup-flow.js';
import { createHealthRouter } from './routes/health.js';
import { createPickupInstructionsRoutes } from './routes/instrucciones-retiro.js';
import { createInternalAlmacenBotRoutes } from './routes/internal-almacen-bot.js';
import { createInternalSafetyEventsRoutes } from './routes/internal-safety-events.js';
import { createMarketplaceReclamarRoutes } from './routes/marketplace-reclamar.js';
import { createMeClaveNumericaRoutes } from './routes/me-clave-numerica.js';
import { createMeConfirmarAccesoBoosterRoutes } from './routes/me-confirmar-acceso-booster.js';
import { createMeConsentsRoutes } from './routes/me-consents.js';
import { createMeEmpresaMiembrosRoutes } from './routes/me-empresa-miembros.js';
import { createMeEmpresaRoutes } from './routes/me-empresa.js';
import { createMeLiquidacionesRoutes } from './routes/me-liquidaciones.js';
import { createMePrimerViajeRoutes } from './routes/me-primer-viaje.js';
import { createMeWakeWordRoutes } from './routes/me-wake-word.js';
import { createMeZonasRoutes } from './routes/me-zonas.js';
import { createMeRoutes } from './routes/me.js';
import { createOfferRoutes } from './routes/offers.js';
import { createPublicPreciosRoutes } from './routes/public-precios.js';
import { createPublicTrackingRoutes } from './routes/public-tracking.js';
import { createRutasRoutes } from './routes/rutas.js';
import { createSignupRequestRoutes } from './routes/signup-request.js';
import {
  MAX_ASSET_BYTES,
  createPublicSiteSettingsRoutes,
  createSiteSettingsRoutes,
} from './routes/site-settings.js';
import { createStakeholderZonasRoutes } from './routes/stakeholder-zonas.js';
import { createSucursalesRoutes } from './routes/sucursales.js';
import {
  MAX_DOCUMENT_BYTES,
  createTransportDocumentsRoutes,
} from './routes/transport-documents.js';
import { createTrayectosTeltonikaRoutes } from './routes/trayectos-teltonika.js';
import { createTripRequestsV2Routes } from './routes/trip-requests-v2.js';
import { createTripRequestsRoutes } from './routes/trip-requests.js';
import { createVehiculosRoutes } from './routes/vehiculos.js';
import { createViajesPropiosRoutes } from './routes/viajes-propios.js';
import { createMePushSubscriptionRoutes, createWebpushPublicRoutes } from './routes/webpush.js';
import {
  MAX_ARCHIVO_DOCUMENTO_BYTES,
  bucketDocumentosFlotaEfectivo,
} from './services/almacen-documentos-flota.js';
import { AlmacenEfimeroPostgres } from './services/almacen-efimero/postgres.js';
import type { ClienteKv } from './services/almacen-efimero/tipos.js';
import { bucketEvidenciaEfectivo } from './services/almacen-evidencia-entrega.js';
import {
  cargarCandidatosBackfill,
  contarCandidatosBackfill,
  persistirBackfill,
  reconstruirTripBackfill,
} from './services/backfill-distancia-adapters.js';
import { ejecutarBackfill } from './services/backfill-distancia-real.js';
import {
  crearLectorConfiguracionComercial,
  leerConfiguracionPublicada,
} from './services/configuracion-comercial.js';
import type { EcoRoutingDeps } from './services/eco-routing-tiempo-real.js';
import {
  crearClienteMatchingEngine,
  crearRankeadorMatching,
  modoMatching,
} from './services/matching-ranking.js';
import { crearEmailSender } from './services/notifications/email-sender.js';
import { EmailSignupRequestNotifier } from './services/notifications/signup-request-email.js';
import type { NotifyOfferDeps } from './services/notify-offer.js';
import type { NotifyTrackingLinkDeps } from './services/notify-tracking-link.js';
import { buildObservabilityServices } from './services/observability/factory.js';
import {
  clienteDesdeBigQuery,
  crearCargadorBigQuery,
  crearLectorObservatorio,
} from './services/observatorio/bigquery.js';
import { crearPublicadorDocumentoSubido } from './services/reconciliar-documentos-pendientes.js';
import { computeRoutes } from './services/routes-api.js';
import { consumeStreamTicket } from './services/sse-ticket.js';
import { configureWebPush, sendPushToUser } from './services/web-push.js';

export interface CreateServerOptions {
  db: Db;
  pool: pg.Pool;
  /**
   * Firebase Admin Auth instance. Inyectable para tests (y null-safe para
   * facilitar tests que no necesitan Firebase, como /health).
   */
  firebaseAuth?: Auth;
  logger?: Logger;
  /**
   * Deps del dispatcher de notificaciones. Inyectado desde main.ts en
   * producción; opcional en tests donde se omite si no se quieren
   * notificaciones reales.
   */
  notify?: NotifyOfferDeps;
  /**
   * Phase 5 PR-L3 — Deps del dispatcher del link público de tracking
   * al shipper (post-accept oferta). Comparte twilioClient con `notify`.
   */
  notifyTrackingLink?: NotifyTrackingLinkDeps;
}

export function createServer(opts: CreateServerOptions): Hono {
  const logger =
    opts.logger ??
    createLogger({
      service: config.SERVICE_NAME,
      version: config.SERVICE_VERSION,
      level: config.LOG_LEVEL,
      pretty: config.NODE_ENV === 'development',
    });

  // Primera infraestructura de correo de la plataforma. Sin RESEND_API_KEY cae
  // al logger y avisa por `warn`: un correo que no sale no puede voltear un
  // alta, pero tampoco puede ser invisible.
  const emailSender = crearEmailSender({
    apiKey: config.RESEND_API_KEY,
    from: config.EMAIL_FROM,
    logger,
    outboxDir: config.EMAIL_OUTBOX_DIR,
  });
  // `.specs/frente4-alta-primer-viaje` §2 y §3: aviso de solicitud nueva a
  // los administradores y enlace de alta al aprobado.
  const signupRequestNotifier = new EmailSignupRequestNotifier({
    sender: emailSender,
    logger,
    webAppUrl: config.WEB_APP_URL,
    ttlHoras: config.ONBOARDING_TOKEN_TTL_HOURS,
  });

  const app = new Hono();

  // ADR-079 §3 — lectura cacheada (≤ 60 s) de la configuración comercial
  // publicada. Una sola instancia por proceso: el admin la invalida al
  // publicar y pricing la consulta al publicar cargas y liquidar.
  const guardiaVisibilidadTransportista = crearGuardiaVisibilidadTransportista({ logger });
  const lectorConfiguracionComercial = crearLectorConfiguracionComercial({
    leer: () => leerConfiguracionPublicada(opts.db),
  });

  // T10-24 / ADR-012 Capa 2 — observatorio urbano en BigQuery. Sin dataset
  // configurado no se crea el cliente y las rutas responden "no configurado".
  const observatorio = config.BIGQUERY_OBSERVATORY_DATASET
    ? (() => {
        const datasetId = config.BIGQUERY_OBSERVATORY_DATASET;
        const cliente = clienteDesdeBigQuery(
          new BigQuery(
            config.GOOGLE_CLOUD_PROJECT ? { projectId: config.GOOGLE_CLOUD_PROJECT } : {},
          ),
        );
        return {
          datasetId,
          cargador: crearCargadorBigQuery(cliente),
          lector: crearLectorObservatorio({ cliente, datasetId }),
        };
      })()
    : null;

  // Request logging middleware
  app.use('*', async (c, next) => {
    const start = Date.now();
    await next();
    const ms = Date.now() - start;
    logger.info(
      {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        duration_ms: ms,
      },
      'request',
    );
  });

  app.use(
    '*',
    cors({
      origin: config.CORS_ALLOWED_ORIGINS,
      credentials: true,
    }),
  );

  app.use('*', secureHeaders());

  // Límite del cuerpo de toda request, antes de que lo lea cualquier rate
  // limit, auth o handler (.specs/limites-entrada-api). Las únicas rutas con
  // más margen son las dos subidas multipart, con el tope de su archivo más el
  // sobre; su 413 `file_too_large` propio no cambia.
  app.use(
    '*',
    createBodyLimitMiddleware({
      logger,
      defaultMaxBytes: DEFAULT_MAX_BODY_BYTES,
      exceptions: [
        {
          method: 'POST',
          path: /^\/transport-orders\/[^/]+\/documents$/,
          maxBytes: MAX_DOCUMENT_BYTES + MULTIPART_ENVELOPE_BYTES,
        },
        {
          method: 'PUT',
          path: /^\/viajes\/[^/]+\/instrucciones-retiro$/,
          maxBytes: MAX_DOCUMENT_BYTES + MULTIPART_ENVELOPE_BYTES,
        },
        {
          method: 'POST',
          path: /^\/documentos\/(vehiculo|conductor)-doc\/[^/]+\/archivo$/,
          maxBytes: MAX_ARCHIVO_DOCUMENTO_BYTES + MULTIPART_ENVELOPE_BYTES,
        },
        {
          method: 'POST',
          path: /^\/admin\/site-settings\/assets$/,
          maxBytes: MAX_ASSET_BYTES + MULTIPART_ENVELOPE_BYTES,
        },
      ],
    }),
  );

  // Almacén efímero compartido entre instancias (límites de intentos, tickets
  // del SSE, dedupe de seguridad, cachés). `ALMACEN_EFIMERO` elige el backend
  // (.specs/retiro-memorystore): `postgres` = tabla UNLOGGED `almacen_efimero`
  // sobre el pool que ya existe (sin conexiones nuevas); `redis` = Memorystore
  // como antes (T9 SEC-001: lazyConnect=true para no crashear el startup si
  // Memorystore no responde; los middlewares fallan cerrados con 503).
  // Misma interfaz en los dos: la lógica de los middlewares no cambia.
  const backendAlmacen = resolverAlmacenEfimero(config);
  let almacenEfimero: ClienteKv;
  if (backendAlmacen === 'postgres') {
    const almacenPg = new AlmacenEfimeroPostgres(opts.pool);
    almacenPg.iniciarLimpieza({ logger });
    almacenEfimero = almacenPg;
  } else {
    const rateLimitRedisTls = buildRedisTlsOptions({
      tls: config.REDIS_TLS,
      caCert: config.REDIS_CA_CERT,
      requireCa: config.NODE_ENV === 'production',
    });
    const redisForRateLimit = new Redis({
      ...(config.REDIS_HOST ? { host: config.REDIS_HOST } : {}),
      port: config.REDIS_PORT,
      ...(config.REDIS_PASSWORD ? { password: config.REDIS_PASSWORD } : {}),
      ...(rateLimitRedisTls ? { tls: rateLimitRedisTls } : {}),
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    });
    redisForRateLimit.on('error', (err) => {
      logger.warn({ err: err.message }, 'rate-limit-pin: Redis error');
    });
    almacenEfimero = redisForRateLimit;
  }
  logger.info({ backend: backendAlmacen }, 'almacen-efimero: backend elegido');

  // P3.c — VAPID config global (idempotente). Si las env vars están
  // ausentes, configureWebPush no hace nada y el wire post-INSERT
  // skipea con warn. Esto permite dev sin VAPID.
  if (config.WEBPUSH_VAPID_PUBLIC_KEY && config.WEBPUSH_VAPID_PRIVATE_KEY) {
    configureWebPush({
      publicKey: config.WEBPUSH_VAPID_PUBLIC_KEY,
      privateKey: config.WEBPUSH_VAPID_PRIVATE_KEY,
      subject: config.WEBPUSH_VAPID_SUBJECT,
    });
  } else {
    logger.warn(
      'VAPID keys ausentes — Web Push deshabilitado. POST /me/push-subscription igual responde 200 pero los mensajes no disparan notif.',
    );
  }

  // Public routes (no auth) — /health (liveness) + /ready (DB ping).
  app.route('/', createHealthRouter({ pool: opts.pool, logger }));

  // T8 SEC-001 Sprint 2b — GET /health/signup-flow liveness probe específico
  // para el synthetic monitor `signup-probe` (T13 SC-1.2.3). Sin DB ni Redis;
  // solo verifica que el route está montado y el proceso vivo. Distinguible
  // de /health para alerting fino post-deploy.
  app.route('/health', createHealthSignupFlowRouter());

  // Public route — /webpush/vapid-public-key (necesario para que el browser
  // pueda subscribe; no es secreto, es la identidad del sender).
  app.route(
    '/webpush',
    createWebpushPublicRoutes({
      ...(config.WEBPUSH_VAPID_PUBLIC_KEY
        ? { vapidPublicKey: config.WEBPUSH_VAPID_PUBLIC_KEY }
        : {}),
    }),
  );

  // Public route — GET /feature-flags (ADR-035 + ADR-036).
  // El cliente lo llama en boot para decidir qué UI renderizar en
  // /login (selector RUT+clave vs email/password legacy). NO requiere
  // auth porque la decisión de UI ocurre ANTES del login.
  app.route('/feature-flags', createFeatureFlagsRoutes({ logger }));

  // T8 SEC-001 Sprint 2b — POST /api/v1/signup-request (SC-1.2.1 + SC-1.2.5
  // + ADR-052). Endpoint público (sin firebase auth) que reemplaza el flow
  // `createUserWithEmailAndPassword` client-side por admin-approval gate.
  //
  // Order CRITICAL: rate-limit middleware se monta ANTES del route para que
  // toda request al path pase por el counter 5/15min/IP (fail-closed 503 si
  // Redis down). Sin esto, attacker podría flood el INSERT a la tabla
  // solicitudes_registro. Cloud Armor cascade (1000/min/IP) actúa como
  // pre-filtro upstream — ver docs/qa/rate-limit-cascade.md.
  const rateLimitSignup = createRateLimitSignupMiddleware({
    redis: almacenEfimero,
    logger,
  });
  app.use('/api/v1/signup-request', rateLimitSignup);
  app.route(
    '/api/v1/signup-request',
    createSignupRequestRoutes({ db: opts.db, logger, notifier: signupRequestNotifier }),
  );

  // Phase 5 PR-L1 — Public tracking del shipper / consignee. NO auth:
  // la defensa es la opacidad del token UUID v4 (122 bits, no enumerable).
  // El handler restringe los datos expuestos (plate parcial, sin
  // driver name, telemetría sólo <30min).
  //
  // ADR-038: Routes API via ADC. Pasamos GOOGLE_CLOUD_PROJECT en lugar
  // de API key — el SA del runtime se autentica via workload identity, y
  // el projectId va en X-Goog-User-Project. Si la env var está ausente,
  // fallback transparente al ETA al centroide regional (PR-L2b).
  //
  // P1-4 (audit 2026-06-14): rate-limit per-IP (60/60s, fail-closed 503 si
  // Redis down) ANTES del handler — el endpoint es público sin auth y sin cap
  // un atacante podía enumerar tokens o agotar recursos (lookup DB + Routes
  // API por hit). Mismo patrón que signup-request. Cloud Armor cascade actúa
  // como pre-filtro upstream — docs/qa/rate-limit-cascade.md.
  const rateLimitPublicTracking = createRateLimitPublicTrackingMiddleware({
    redis: almacenEfimero,
    logger,
  });
  app.use('/public/tracking/*', rateLimitPublicTracking);
  app.route(
    '/public/tracking',
    createPublicTrackingRoutes({
      db: opts.db,
      logger,
      ...(config.GOOGLE_CLOUD_PROJECT ? { routesProjectId: config.GOOGLE_CLOUD_PROJECT } : {}),
    }),
  );

  // Protected routes — OIDC token from allowed Cloud Run SA required
  const authMiddleware = createAuthMiddleware({
    apiAudience: config.API_AUDIENCE,
    allowedCallerSa: config.ALLOWED_CALLER_SA,
    logger,
  });

  app.use('/trip-requests/*', authMiddleware);
  app.route('/trip-requests', createTripRequestsRoutes({ db: opts.db, logger }));

  // Almacén efímero del bot de WhatsApp (.specs/retiro-memorystore): el bot no
  // llega a Cloud SQL, así que con ALMACEN_EFIMERO=postgres guarda sus sesiones
  // y su dedupe acá. Mismo OIDC que /trip-requests; solo claves `bot:`.
  app.use('/internal/almacen-bot', authMiddleware);
  app.use('/internal/almacen-bot/*', authMiddleware);
  app.route(
    '/internal/almacen-bot',
    createInternalAlmacenBotRoutes({ almacen: almacenEfimero, logger }),
  );

  // Endpoint interno: POST /internal/safety-events (Task 10).
  // Auth propia vía OIDC (Pub/Sub push SA). NO usa firebaseAuthMiddleware.
  const safetyTwilioClient = opts.notify?.twilioClient ?? null;
  app.route(
    '/internal/safety-events',
    createInternalSafetyEventsRoutes({
      db: opts.db,
      redis: almacenEfimero,
      logger,
      config: {
        safetyPushCallerSa: config.SAFETY_PUSH_CALLER_SA,
        apiAudience: config.API_AUDIENCE,
        contentSidSafetyAlert: config.CONTENT_SID_SAFETY_ALERT,
      },
      sendWhatsapp: safetyTwilioClient
        ? (a) => safetyTwilioClient.sendContent(a)
        : async (a) => {
            logger.warn({ to: a.to }, 'internal-safety-events: whatsapp no configurado, skip');
          },
    }),
  );

  // End-user routes (Firebase ID token required). /me es especial: no usa
  // userContext middleware porque el user puede no existir aún en la DB
  // (post-signup pre-onboarding).
  if (opts.firebaseAuth) {
    const firebaseAuthMiddleware = createFirebaseAuthMiddleware({
      auth: opts.firebaseAuth,
      logger,
      // SSE de chat: se autentica con ticket efímero por query (no el Firebase
      // ID token, que se filtraba a Cloud Trace/Logging — fix-sse-ticket-auth).
      sseTicketStore: (ticket, assignmentId) =>
        consumeStreamTicket({ redis: almacenEfimero, ticket, assignmentId }),
    });
    // Impersonación auditada: guard de escritura. Se monta per-group DESPUÉS de
    // userContext (autoriza solo empresas de prueba). En grupos sin userContext
    // (/me raíz, /empresas onboarding) fail-closea toda mutación impersonada.
    // Cobertura: check-impersonation-wire-completeness.ts.
    const impersonationWriteGuardMiddleware = createImpersonationWriteGuardMiddleware({
      logger,
      db: opts.db,
      platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
    });
    app.use('/me', firebaseAuthMiddleware);
    app.use('/me/*', firebaseAuthMiddleware);
    // /me raíz + sub-paths: sin userContext acá → el guard fail-closea las
    // mutaciones impersonadas (no se puede cambiar clave/consents/perfil del
    // target mientras se impersona).
    app.use('/me', impersonationWriteGuardMiddleware);
    app.use('/me/*', impersonationWriteGuardMiddleware);
    // userContext requerido para /me/push-subscription (necesita user.id).
    // /me raíz queda con solo firebase auth (acepta users pre-onboarding).
    const userContextMiddlewareForMe = createUserContextMiddleware({
      db: opts.db,
      logger,
    });
    app.use('/me/push-subscription', userContextMiddlewareForMe);
    app.use('/me/push-subscription/*', userContextMiddlewareForMe);
    const meRouter = createMeRoutes({ db: opts.db, logger });
    meRouter.route('/push-subscription', createMePushSubscriptionRoutes({ db: opts.db, logger }));
    // Stakeholder consent grants (ADR-028 §"Acciones derivadas §7"). Sólo
    // requiere firebaseAuth — el handler resuelve userId vía firebase_uid.
    meRouter.route('/consents', createMeConsentsRoutes({ db: opts.db, logger }));
    // Stakeholder geo aggregations k-anonimizadas (gap B2 / D11, ADR-041 +
    // ADR-042). GET /me/stakeholder/zonas/:slug/agregaciones. Sólo requiere
    // firebaseAuth — el handler resuelve userId vía firebase_uid y enforce
    // RBAC rol stakeholder_sostenibilidad + gate k-anon dataset-level.
    meRouter.route('/stakeholder', createStakeholderZonasRoutes({ db: opts.db, logger }));
    // ADR-035 Wave 4 PR 3 — setear/rotar clave numérica del usuario.
    // Solo firebaseAuth (no userContext) porque el handler resuelve
    // userId vía firebase_uid; aplica a cualquier usuario logueado,
    // incluso pre-onboarding.
    meRouter.route('/', createMeClaveNumericaRoutes({ db: opts.db, logger }));
    // Cobra Hoy historial (requiere userContext para empresa activa).
    app.use('/me/cobra-hoy/*', userContextMiddlewareForMe);
    meRouter.route('/', createCobraHoyMeRoutes({ db: opts.db, logger }));
    // Liquidaciones del carrier activo (ADR-031 §4.1). Requiere
    // userContext + flag PRICING_V2_ACTIVATED.
    app.use('/me/liquidaciones', userContextMiddlewareForMe);
    meRouter.route('/', createMeLiquidacionesRoutes({ db: opts.db, logger }));
    // Wake-word "Oye Booster" (ADR-036, T10-22): config de Picovoice para la
    // PWA del conductor. userContext precede el mount.
    app.use('/me/wake-word', userContextMiddlewareForMe);
    meRouter.route(
      '/',
      createMeWakeWordRoutes({
        logger,
        config: {
          activado: config.WAKE_WORD_VOICE_ACTIVATED,
          accessKey: config.PICOVOICE_ACCESS_KEY,
          keywordUrl: config.WAKE_WORD_KEYWORD_URL,
          modelUrl: config.WAKE_WORD_MODEL_URL,
          sensibilidad: config.WAKE_WORD_SENSITIVITY,
        },
      }),
    );
    // equipo-de-la-empresa — /me/empresa/miembros: la empresa gestiona su
    // propia gente. userContext precede el mount (la autorización sale de la
    // membresía activa del caller; el empresaId nunca viene del cliente).
    //
    // OJO con el orden: los sub-mounts de `meRouter` tienen que registrarse
    // ANTES de `app.route('/me', meRouter)`. Registrarlos después compila,
    // pasa los tests unitarios del router aislado… y devuelve 404 en la app
    // real (detectado en la prueba end-to-end).
    app.use('/me/empresa/miembros', userContextMiddlewareForMe);
    app.use('/me/empresa/miembros/*', userContextMiddlewareForMe);
    meRouter.route(
      '/empresa/miembros',
      createMeEmpresaMiembrosRoutes({
        db: opts.db,
        logger,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
      }),
    );
    // confirmar-acceso-booster — POST /me/confirmar-acceso-booster: la persona
    // confirma desde su sesión el código que el admin de Booster le entregó en
    // persona. userContext precede el mount; el guard de `/me/*` corre antes
    // que él y bloquea toda escritura impersonada (el handler también la
    // rechaza).
    app.use('/me/confirmar-acceso-booster', userContextMiddlewareForMe);
    meRouter.route(
      '/confirmar-acceso-booster',
      createMeConfirmarAccesoBoosterRoutes({
        db: opts.db,
        logger,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
      }),
    );
    // Opt-in de huella — GET/PATCH /me/empresa. userContext precede el mount;
    // el empresaId sale de la membresía activa (nunca del cliente).
    app.use('/me/empresa', userContextMiddlewareForMe);
    app.use('/me/empresa/*', userContextMiddlewareForMe);
    meRouter.route('/empresa', createMeEmpresaRoutes({ db: opts.db, logger }));
    // CRUD zonas de matching del transportista. userContext precede el mount;
    // el empresaId sale de la membresía activa (nunca del cliente).
    app.use('/me/zonas', userContextMiddlewareForMe);
    app.use('/me/zonas/*', userContextMiddlewareForMe);
    meRouter.route('/zonas', createMeZonasRoutes({ db: opts.db, logger }));
    // «Tu primer viaje» — GET /me/primer-viaje (`.specs/frente4-alta-primer-viaje`
    // §5). userContext precede el mount; la empresa sale de la membresía activa.
    app.use('/me/primer-viaje', userContextMiddlewareForMe);
    meRouter.route('/primer-viaje', createMePrimerViajeRoutes({ db: opts.db, logger }));

    app.route('/me', meRouter);

    // Empresas — POST /empresas/onboarding crea user+empresa+membership.
    // Solo firebaseAuth (no userContext) porque el user todavía no existe
    // en la DB cuando llama acá.
    // alta-cliente-autocontenida — `POST /empresas/onboarding-admin` queda
    // FUERA del chain de Firebase: lo completa alguien que todavía no existe
    // en la plataforma, con el token one-shot como única credencial. El resto
    // de `/empresas/*` mantiene el chain intacto (`skipOnboardingAdmin` corta
    // solo para ese método+path exacto).
    app.use('/empresas/*', skipOnboardingAdmin(firebaseAuthMiddleware));
    // Sin userContext (onboarding) → fail-closed: bloquea onboarding impersonado.
    app.use('/empresas/*', skipOnboardingAdmin(impersonationWriteGuardMiddleware));
    // Al perder la sesión como barrera, el endpoint necesita su propia defensa
    // (spec §6 constraint 4): rate limit por IP fail-closed — si Redis cae,
    // responde 503 en vez de dejar pasar.
    //
    // Cubo PROPIO (`keyPrefix`): el flujo completo pasa por el signup público
    // y por acá, así que compartir presupuesto lo descontaría dos veces, y una
    // oficina tras un NAT no podría completar altas porque otro pidió acceso
    // desde la misma IP. Detectado probando el flujo end-to-end (429).
    app.use(
      '/empresas/onboarding-admin',
      createRateLimitSignupMiddleware({
        redis: almacenEfimero,
        logger,
        keyPrefix: 'rl:onboarding-alta:',
      }),
    );
    app.route(
      '/empresas',
      createEmpresaRoutes({
        db: opts.db,
        logger,
        auth: opts.firebaseAuth,
        selfOnboardingEnabled: config.EMPRESA_SELF_ONBOARDING_ENABLED,
        adminProvisionedOnboardingEnabled: config.ADMIN_PROVISIONED_ONBOARDING_ENABLED,
        onboardingTokenSecret: config.ONBOARDING_TOKEN_SIGNING_SECRET,
      }),
    );

    // Trip requests v2 (canonical) — Firebase auth + userContext porque
    // el shipper ya tiene empresa onboardeada. activeMembership.empresa
    // se usa como shipper_empresa_id.
    const userContextMiddleware = createUserContextMiddleware({ db: opts.db, logger });
    // Config para emisión de certificados de huella de carbono. Se usa
    // como fire-and-forget cuando un viaje pasa a 'entregado' (desde
    // /trip-requests-v2/:id/confirmar-recepcion o /assignments/:id/confirmar-entrega).
    // Si las env vars no están seteadas, el wire skipea el cert con warn
    // (útil en dev sin KMS); en prod Terraform las inyecta siempre.
    // verifyBaseUrl es la primera entrada de API_AUDIENCE (URL pública,
    // ej. https://api.boosterchile.com).
    const certConfig = {
      ...(config.CERTIFICATE_SIGNING_KEY_ID ? { kmsKeyId: config.CERTIFICATE_SIGNING_KEY_ID } : {}),
      ...(config.CERTIFICATES_BUCKET ? { certificatesBucket: config.CERTIFICATES_BUCKET } : {}),
      verifyBaseUrl: config.API_AUDIENCE[0] ?? 'https://api.boosterchile.com',
    };

    // Política de cierre flexible documental (ADR-070, F4-4a). Compartida por
    // los dos endpoints de cierre (shipper confirmar-recepcion + carrier POD).
    // `requireDocumentSince` parsea la env ISO date a Date UTC; si está ausente
    // queda null y el guard NO aplica precondición aunque el flag esté ON
    // (defensa contra bloquear viajes en ruta antes de definir el corte).
    const documentClosePolicy = {
      requireDocumentToClose: config.REQUIRE_DOCUMENT_TO_CLOSE,
      requireTedDecode: config.REQUIRE_TED_DECODE,
      requireDocumentSince: config.REQUIRE_DOCUMENT_TO_CLOSE_SINCE
        ? new Date(`${config.REQUIRE_DOCUMENT_TO_CLOSE_SINCE}T00:00:00.000Z`)
        : null,
    };

    app.use('/trip-requests-v2/*', firebaseAuthMiddleware);
    app.use('/trip-requests-v2/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/trip-requests-v2',
      createTripRequestsV2Routes({
        db: opts.db,
        logger,
        certConfig,
        documentClosePolicy,
        // `.specs/foto-entrega`: el generador ve la foto de la entrega.
        deliveryEvidenceBucket: bucketEvidenciaEfectivo(
          config.NODE_ENV,
          config.DELIVERY_EVIDENCE_BUCKET,
        ),
        ...(opts.notify ? { notify: opts.notify } : {}),
        // Enlace de seguimiento vigente al destinatario cuando cambia su contacto.
        ...(opts.notifyTrackingLink ? { notifyTrackingLink: opts.notifyTrackingLink } : {}),
        notifyTrackingLinkEmail: {
          db: opts.db,
          logger,
          emailSender,
          webAppUrl: config.WEB_APP_URL,
        },
        // T10-21 — ranking local, en sombra o en matching-engine (flags).
        ranking: crearRankeadorMatching({
          modo: modoMatching({
            viaMicroservicio: config.MATCHING_VIA_MICROSERVICE,
            sombra: config.MATCHING_SHADOW,
          }),
          remoto: config.MATCHING_ENGINE_URL
            ? crearClienteMatchingEngine({ url: config.MATCHING_ENGINE_URL })
            : null,
          logger,
        }),
        // ADR-079 — tasa congelada al publicar con PRICING_V3_ACTIVATED.
        lectorComercial: lectorConfiguracionComercial,
        // Task 4 (medicion-huella-segmento): geocodificar origen al crear.
        ...(config.GOOGLE_CLOUD_PROJECT ? { routesProjectId: config.GOOGLE_CLOUD_PROJECT } : {}),
      }),
    );

    // Offers — endpoints carrier-side: GET mine + POST accept/reject.
    // Mismo chain firebaseAuth + userContext.
    // ADR-079 §5 — ninguna respuesta a transportista/conductor lleva claves
    // privadas del generador (fail-closed). Va antes de auth para envolver
    // la respuesta final de toda la cadena.
    app.use('/offers/*', guardiaVisibilidadTransportista);
    app.use('/offers/*', firebaseAuthMiddleware);
    app.use('/offers/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/offers',
      createOfferRoutes({
        db: opts.db,
        logger,
        ...(opts.notify ? { notify: opts.notify } : {}),
        ...(opts.notifyTrackingLink ? { notifyTrackingLink: opts.notifyTrackingLink } : {}),
        // seguimiento-por-correo: sin RESEND_API_KEY el sender registra el
        // intento y la marca queda libre para cuando exista el secreto.
        notifyTrackingLinkEmail: {
          db: opts.db,
          logger,
          emailSender,
          webAppUrl: config.WEB_APP_URL,
        },
      }),
    );

    // BARH-23 — reclamar cargas sin oferta (matching intacto).
    app.use('/marketplace/*', guardiaVisibilidadTransportista);
    app.use('/marketplace/*', firebaseAuthMiddleware);
    app.use('/marketplace/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/marketplace',
      createMarketplaceReclamarRoutes({
        db: opts.db,
        logger,
        ...(opts.notifyTrackingLink ? { notifyTrackingLink: opts.notifyTrackingLink } : {}),
        notifyTrackingLinkEmail: {
          db: opts.db,
          logger,
          emailSender,
          webAppUrl: config.WEB_APP_URL,
        },
      }),
    );

    // Repositorio documental de transporte (ADR-070, frente F4-4a). Mismo
    // chain firebaseAuth + userContext: el generador de carga (dueño) o el
    // transportista asignado suben/listan/corrigen/descargan documentos
    // tributarios de terceros que amparan la carga de una orden. La
    // autorización por tenant (shipper-owner | carrier-assigned) la resuelve
    // el handler contra `viajes`/`asignaciones`. El worker decodificador del
    // TED es de la sub-fase 4b.
    const transportDocsRouter = createTransportDocumentsRoutes({
      db: opts.db,
      logger,
      ...(config.TRANSPORT_DOCUMENTS_BUCKET
        ? { transportDocumentsBucket: config.TRANSPORT_DOCUMENTS_BUCKET }
        : {}),
      ...(config.DOCUMENT_UPLOADED_TOPIC
        ? { documentUploadedTopic: config.DOCUMENT_UPLOADED_TOPIC }
        : {}),
    });
    // Review F4-4a finding 5 — rate-limit per-user (uid) / fallback-IP de las
    // ESCRITURAS (POST), fail-closed 503 si Redis down. Se monta DESPUÉS de
    // firebaseAuth (necesita `firebaseClaims.uid`) y antes del handler. Las
    // lecturas (GET) lo atraviesan sin consumir cuota. 20 escrituras/60s.
    const rateLimitTransportDocs = createRateLimitTransportDocumentsMiddleware({
      redis: almacenEfimero,
      logger,
    });
    for (const prefix of ['/transport-orders/*', '/documents/*']) {
      app.use(prefix, firebaseAuthMiddleware);
      app.use(prefix, rateLimitTransportDocs);
      app.use(prefix, userContextMiddleware, impersonationWriteGuardMiddleware);
    }
    app.route('/', transportDocsRouter);

    // Instrucciones de retiro (spec instrucciones-retiro): el QR o comprobante
    // del lugar de retiro. Mismo borde que el repositorio documental:
    // firebaseAuth + rate-limit de escrituras + userContext + guard de
    // impersonación, y la autorización por viaje la resuelve el handler con
    // autorizarSobreViaje. Comparte la cuota de escrituras de documentos.
    const pickupInstructionsRouter = createPickupInstructionsRoutes({
      db: opts.db,
      logger,
      ...(config.INSTRUCCIONES_RETIRO_BUCKET ? { bucket: config.INSTRUCCIONES_RETIRO_BUCKET } : {}),
    });
    app.use('/viajes/*', firebaseAuthMiddleware);
    app.use('/viajes/*', rateLimitTransportDocs);
    app.use('/viajes/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/', pickupInstructionsRouter);

    // Admin jobs — endpoints internos disparados por Cloud Scheduler
    // (P3.d chat WhatsApp fallback). Auth: OIDC token con email = SA del
    // scheduler (INTERNAL_CRON_CALLER_SA). Si la env var no está,
    // skippeamos el wire (ningún caller pasa el middleware).
    // T10-23 — eco-routing en tiempo real detrás de flag (default OFF). Una sola
    // instancia de deps para `driver-position` y el barrido del scheduler, así
    // comparten el throttle por asignación.
    const ecoRoutingDeps: EcoRoutingDeps | undefined = config.ECO_ROUTING_REALTIME_ACTIVATED
      ? {
          computeRoutes,
          sendPush: ({ userId, payload }) =>
            sendPushToUser({ db: opts.db, logger, userId, payload }),
          now: Date.now,
          throttle: new Map<string, number>(),
        }
      : undefined;
    if (config.INTERNAL_CRON_CALLER_SA) {
      const cronAuthMiddleware = createAuthMiddleware({
        apiAudience: config.API_AUDIENCE,
        allowedCallerSa: config.INTERNAL_CRON_CALLER_SA,
        logger,
      });
      app.use('/admin/jobs/*', cronAuthMiddleware);
      app.route(
        '/admin/jobs',
        createAdminJobsRoutes({
          db: opts.db,
          logger,
          twilioClient: opts.notify?.twilioClient ?? null,
          contentSidChatUnread: config.CONTENT_SID_CHAT_UNREAD ?? null,
          webAppUrl: config.WEB_APP_URL,
          firebaseAuth: opts.firebaseAuth ?? null,
          // T9 SEC-001 boundary-closure — pool para el reaper de cuentas IdP.
          pool: opts.pool,
          // T10-21 — reconciliación del worker TED (document-service).
          publicarDocumentoSubido: config.DOCUMENT_UPLOADED_TOPIC
            ? crearPublicadorDocumentoSubido(config.DOCUMENT_UPLOADED_TOPIC)
            : null,
          // T10-24 — export del observatorio a BigQuery (si hay dataset).
          ...(observatorio
            ? {
                observatorio: {
                  datasetId: observatorio.datasetId,
                  cargador: observatorio.cargador,
                  conPresentacion: config.OBSERVATORIO_PRESENTACION_ACTIVADA,
                },
              }
            : {}),
          // T10-23 — barrido por minuto de viajes con Teltonika (mismas deps).
          ...(ecoRoutingDeps
            ? { ecoRouting: { deps: ecoRoutingDeps, routesProjectId: config.GOOGLE_CLOUD_PROJECT } }
            : {}),
          // Gap B5 — cron de membresías. No inyectamos gateway: el route usa
          // `noopMembershipPaymentGateway` por default (⚠️ STUB, NO mueve
          // dinero). Cuando exista `payment-provider`, inyectar el real acá.
        }),
      );
    } else {
      logger.warn('INTERNAL_CRON_CALLER_SA ausente — endpoints /admin/jobs/* deshabilitados');
    }

    // Assignments — endpoints sobre assignment lifecycle + chat.
    //   - PATCH /:id/confirmar-entrega → createAssignmentsRoutes (carrier POD)
    //   - {POST,GET,PATCH} /:id/messages* → createChatRoutes (chat shipper↔carrier)
    //
    // Composición: el assignmentsRouter monta el chatRouter como sub-route
    // (sin prefix adicional) para que ambos compartan /assignments. Las
    // rutas no chocan porque los paths internos son distintos
    // (/:id/confirmar-entrega vs /:id/messages*).
    app.use('/assignments/*', guardiaVisibilidadTransportista);
    app.use('/assignments/*', firebaseAuthMiddleware);
    app.use('/assignments/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    const assignmentsRouter = createAssignmentsRoutes({
      db: opts.db,
      logger,
      certConfig,
      // ADR-095 §4: aviso de oferta al buscar reemplazo tras un desistimiento.
      ...(opts.notify ? { notify: opts.notify } : {}),
      // `.specs/foto-entrega`: foto de la entrega del conductor.
      deliveryEvidenceBucket: bucketEvidenciaEfectivo(
        config.NODE_ENV,
        config.DELIVERY_EVIDENCE_BUCKET,
      ),
      // `.specs/frente2-cierre` D2: «Enviar al cliente» del certificado de un viaje propio.
      emailSender,
      // Cierre flexible documental (ADR-070, F4-4a) en el POD del carrier.
      documentClosePolicy,
      // ADR-038: Routes API via ADC. GOOGLE_CLOUD_PROJECT va como
      // X-Goog-User-Project. Sin él, GET /assignments/:id/eco-route
      // devuelve polyline_encoded=null con status='no_routes_api_key'.
      ...(config.GOOGLE_CLOUD_PROJECT ? { routesProjectId: config.GOOGLE_CLOUD_PROJECT } : {}),
      // T8/T9 (medicion-huella-segmento): radio del geofence del origen que
      // POST /:id/driver-position devuelve evaluado a la PWA del conductor.
      geofenceRadiusM: config.GEOFENCE_RADIUS_M,
      // T10-23: eco-routing en tiempo real detrás de flag (default OFF).
      ...(ecoRoutingDeps ? { ecoRouting: ecoRoutingDeps } : {}),
    });
    const chatRouter = createChatRoutes({
      db: opts.db,
      logger,
      webAppUrl: config.WEB_APP_URL,
      // Redis para emitir los tickets efímeros del SSE (fix-sse-ticket-auth).
      redis: almacenEfimero,
      ...(config.CHAT_ATTACHMENTS_BUCKET
        ? { attachmentsBucket: config.CHAT_ATTACHMENTS_BUCKET }
        : {}),
      ...(config.CHAT_PUBSUB_TOPIC ? { pubsubTopic: config.CHAT_PUBSUB_TOPIC } : {}),
    });
    assignmentsRouter.route('/', chatRouter);
    // Cobra Hoy assignment-scoped (ADR-029 + ADR-032).
    assignmentsRouter.route('/', createCobraHoyAssignmentsRoutes({ db: opts.db, logger }));
    app.route('/assignments', assignmentsRouter);

    // Certificates — listado privado (auth shipper) + verify público.
    //
    // GET /certificates                       → auth shipper requerido
    // GET /certificates/:tracking_code/verify → PÚBLICO (sin auth)
    //
    // Hono no permite mezclar middlewares por método/path nativamente,
    // así que envolvemos firebaseAuth + userContext en wrappers que
    // hacen short-circuit al `next()` si la URL matchea verify. El cost
    // del check es 1 regex por request (despreciable) y mantiene la URL
    // elegante /certificates/:tracking/verify (en vez de algo como
    // /public/verify-cert/:tracking).
    // skipPublicVerify (middleware/skip-public-verify.ts, testeado) aplica
    // el short-circuit del path público GET /verify a cada middleware del
    // chain.
    app.use('/certificates/*', skipPublicVerify(firebaseAuthMiddleware));
    app.use('/certificates/*', skipPublicVerify(userContextMiddleware));
    // Guard tras userContext, con el mismo short-circuit del /verify público.
    app.use('/certificates/*', skipPublicVerify(impersonationWriteGuardMiddleware));
    app.route('/certificates', createCertificatesRoutes({ db: opts.db, logger, certConfig }));

    // Admin: gestión de dispositivos Teltonika pendientes (open enrollment).
    app.use('/admin/dispositivos-pendientes/*', firebaseAuthMiddleware);
    app.use(
      '/admin/dispositivos-pendientes/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/dispositivos-pendientes',
      createAdminDispositivosRoutes({ db: opts.db, logger }),
    );

    // Platform-admin asocia un Teltonika pendiente a un camión de cualquier
    // transportista. Mismo chain que empresas: el path exacto y el `/*`.
    app.use('/admin/plataforma/dispositivos', firebaseAuthMiddleware);
    app.use('/admin/plataforma/dispositivos/*', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/dispositivos',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/plataforma/dispositivos/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/plataforma/dispositivos',
      createAdminDispositivosPlataformaRoutes({ db: opts.db, logger }),
    );

    // Platform-admin: la flota de todas las empresas, solo lectura
    // (`.specs/flota-plataforma`). Mismo chain que dispositivos.
    app.use('/admin/plataforma/flota', firebaseAuthMiddleware);
    app.use('/admin/plataforma/flota/*', firebaseAuthMiddleware);
    app.use('/admin/plataforma/flota', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/admin/plataforma/flota/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/admin/plataforma/flota', createAdminFlotaPlataformaRoutes({ db: opts.db, logger }));

    // Platform-admin: indicadores del negocio del Inicio del panel, solo
    // lectura (`.specs/una-sola-verdad-por-dato`). Mismo chain que la flota.
    app.use('/admin/plataforma/indicadores', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/indicadores',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/plataforma/indicadores',
      createAdminIndicadoresRoutes({ db: opts.db, logger }),
    );

    // Platform-admin: lo que espera a alguien de Booster, para el Inicio del
    // panel; solo lectura (`.specs/frente10-panel-pendientes`). Mismo chain.
    app.use('/admin/plataforma/pendientes', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/pendientes',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route('/admin/plataforma/pendientes', createAdminPendientesRoutes({ db: opts.db, logger }));

    // Platform-admin: solicitudes «Pedir a Booster» abiertas y resolverlas
    // (`.specs/frente2-cierre` §3.4). Mismo chain que la flota.
    app.use('/admin/plataforma/solicitudes', firebaseAuthMiddleware);
    app.use('/admin/plataforma/solicitudes/*', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/solicitudes',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/plataforma/solicitudes/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/plataforma/solicitudes',
      createAdminSolicitudesBoosterRoutes({ db: opts.db, logger }),
    );

    // Platform-admin: revisión del análisis de combustible por camión
    // (`.specs/desviacion-combustible-confiable`, plan 3a). Mismo chain.
    app.use('/admin/plataforma/combustible', firebaseAuthMiddleware);
    app.use('/admin/plataforma/combustible/*', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/combustible',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/plataforma/combustible/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/plataforma/combustible',
      createAdminCombustibleRoutes({ db: opts.db, logger }),
    );

    // Panel de plataforma: desistimientos tardíos, causas y suspensiones (ADR-095 §4).
    app.use('/admin/plataforma/desistimientos', firebaseAuthMiddleware);
    app.use('/admin/plataforma/desistimientos/*', firebaseAuthMiddleware);
    app.use(
      '/admin/plataforma/desistimientos',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/plataforma/desistimientos/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/plataforma/desistimientos',
      createAdminDesistimientosRoutes({
        db: opts.db,
        logger,
        evidenceBucket: bucketEvidenciaEfectivo(config.NODE_ENV, config.DELIVERY_EVIDENCE_BUCKET),
      }),
    );

    // Admin platform-wide: gestión de adelantos Cobra Hoy (ADR-029 v1 /
    // ADR-032). Auth con requirePlatformAdmin dentro del handler (regla
    // única de acceso al panel; no por rol de empresa).
    app.use('/admin/cobra-hoy/*', firebaseAuthMiddleware);
    app.use('/admin/cobra-hoy/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/admin/cobra-hoy', createAdminCobraHoyRoutes({ db: opts.db, logger }));

    // Admin platform-wide: CRUD de organizaciones stakeholder (ADR-034).
    // Auth con requirePlatformAdmin en el handler.
    app.use('/admin/stakeholder-orgs/*', firebaseAuthMiddleware);
    app.use('/admin/stakeholder-orgs/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/stakeholder-orgs',
      createAdminStakeholderOrgsRoutes({
        db: opts.db,
        logger,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
      }),
    );

    // T10-24 / ADR-012 Capa 2 — observatorio urbano (vista interna). Auth con
    // requirePlatformAdmin en el handler.
    app.use('/admin/observatorio/*', firebaseAuthMiddleware);
    app.use('/admin/observatorio/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/observatorio',
      createAdminObservatorioRoutes({ logger, lector: observatorio?.lector ?? null }),
    );

    // T10 SEC-001 Sprint 2b — admin signup-requests (ADR-052 + SC-1.2.1).
    // Mismo middleware chain que stakeholder-orgs.
    // Feature flag SIGNUP_REQUEST_FLOW_ACTIVATED gate dentro del handler.
    app.use('/admin/signup-requests/*', firebaseAuthMiddleware);
    app.use('/admin/signup-requests/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/signup-requests',
      createAdminSignupRequestsRoutes({
        db: opts.db,
        logger,
        auth: opts.firebaseAuth,
        notifier: signupRequestNotifier,
      }),
    );

    // Fase 3.5 (onboarding-flow-redesign) — POST /admin/empresas/:id/miembros.
    // Suma personas a una empresa que YA existe, el caso que el onboarding no
    // cubre (RUT registrado → 409). Mismo chain que signup-requests; la
    // autorización real la da `requirePlatformAdmin` dentro del handler.
    app.use('/admin/empresas', firebaseAuthMiddleware);
    app.use('/admin/empresas/*', firebaseAuthMiddleware);
    app.use('/admin/empresas', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/admin/empresas/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/empresas',
      createAdminEmpresaMiembrosRoutes({
        db: opts.db,
        logger,
        auth: opts.firebaseAuth,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
      }),
    );

    // alta-personal-booster — el platform-admin da de alta a otra persona de
    // Booster con acceso al panel. Mismo chain que /admin/empresas; la
    // autorización real la da `requirePlatformAdmin` dentro de cada handler.
    // La lista de Terraform sigue decidiendo quién entra: se pasa para marcar
    // `en_lista` y decidir si el código sale por correo.
    app.use('/admin/personal-booster', firebaseAuthMiddleware);
    app.use('/admin/personal-booster/*', firebaseAuthMiddleware);
    app.use('/admin/personal-booster', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/admin/personal-booster/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/personal-booster',
      createAdminPersonalBoosterRoutes({
        db: opts.db,
        logger,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
      }),
    );

    // restablecer-clave-panel — el platform-admin emite un código de un solo
    // uso para una persona que olvidó su clave (el «reset admin» del ADR-035).
    // Mismo chain que /admin/empresas; la autorización real la da
    // `requirePlatformAdmin` dentro del handler.
    app.use('/admin/usuarios/*', firebaseAuthMiddleware);
    app.use('/admin/usuarios/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/usuarios',
      createAdminRestablecerClaveRoutes({
        db: opts.db,
        logger,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
      }),
    );

    // ADR-039 — Site Settings Runtime Configuration. Admin edita marca
    // y copy desde la PWA; demo/login/onboarding leen la versión
    // publicada via GET /public/site-settings (cache 5min).
    app.use('/admin/site-settings/*', firebaseAuthMiddleware);
    app.use('/admin/site-settings/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/site-settings',
      createSiteSettingsRoutes({
        db: opts.db,
        logger,
        publicAssetsBucket: config.PUBLIC_ASSETS_BUCKET,
      }),
    );
    // Endpoint público sin auth — sirve la versión publicada con cache.
    app.route('/public', createPublicSiteSettingsRoutes({ db: opts.db, logger }));
    // T10-29 — precios públicos (solo servicios en UF y huella; sin
    // comisiones). Mismo lector con caché ≤ 60 s que pricing.
    app.route(
      '/public',
      createPublicPreciosRoutes({ logger, lector: lectorConfiguracionComercial }),
    );

    // ADR-079 §3 — configuración comercial (tasas de comisión, servicios en
    // UF, financiamiento, IVA) editable por el platform-admin. El lector con
    // caché ≤ 60 s es compartido con pricing (publicar carga, liquidar v3).
    app.use('/admin/configuracion-comercial', firebaseAuthMiddleware);
    app.use('/admin/configuracion-comercial/*', firebaseAuthMiddleware);
    app.use(
      '/admin/configuracion-comercial',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/configuracion-comercial/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/configuracion-comercial',
      createAdminConfiguracionComercialRoutes({
        db: opts.db,
        logger,
        lector: lectorConfiguracionComercial,
      }),
    );

    // ADR-079 §3 — configuración comercial (tasas de comisión, servicios en
    // UF, financiamiento, IVA) editable por el platform-admin. El lector con
    // caché ≤ 60 s es compartido con pricing (publicar carga, liquidar v3).
    app.use('/admin/configuracion-comercial', firebaseAuthMiddleware);
    app.use('/admin/configuracion-comercial/*', firebaseAuthMiddleware);
    app.use(
      '/admin/configuracion-comercial',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.use(
      '/admin/configuracion-comercial/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    app.route(
      '/admin/configuracion-comercial',
      createAdminConfiguracionComercialRoutes({
        db: opts.db,
        logger,
        lector: lectorConfiguracionComercial,
      }),
    );

    // ADR-080 — conciliación del mandato de cobro (platform-admin). Detrás de
    // MANDATO_COBRO_ACTIVATED (404 con el flag apagado).
    app.use('/admin/mandato-cobro', firebaseAuthMiddleware);
    app.use('/admin/mandato-cobro/*', firebaseAuthMiddleware);
    app.use('/admin/mandato-cobro', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/admin/mandato-cobro/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/admin/mandato-cobro', createAdminMandatoCobroRoutes({ db: opts.db, logger }));

    // D1 — Admin seed demo (POST/DELETE /admin/seed/demo) RETIRADO —
    // chore/retiro-subsistema-demo (el seed y deleteDemo se eliminaron).

    // ADR-033 §8 — Admin matching backtest. Mismo guard platform-admin.
    app.use('/admin/matching/*', firebaseAuthMiddleware);
    app.use('/admin/matching/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/admin/matching', createAdminMatchingBacktestRoutes({ db: opts.db, logger }));

    // F0-0 paso 1 — backfill de re-derivación de distancia real. Gate
    // platform-admin (requirePlatformAdmin), NO /admin/jobs (SA de cron) ni JWT genérico:
    // reescribe la huella de toda la flota. Default dry-run; escritura exige
    // confirmación explícita + conteo que coincide.
    app.use('/admin/backfill-distancia/*', firebaseAuthMiddleware);
    app.use(
      '/admin/backfill-distancia/*',
      userContextMiddleware,
      impersonationWriteGuardMiddleware,
    );
    const backfillDistanciaProjectId = config.GOOGLE_CLOUD_PROJECT;
    app.route(
      '/admin/backfill-distancia',
      createAdminBackfillDistanciaRoutes({
        logger,
        contarCandidatos: () => contarCandidatosBackfill(opts.db),
        correrBackfill: (dryRun) =>
          ejecutarBackfill({
            logger,
            dryRun,
            cargarCandidatos: (cursor, limite) => cargarCandidatosBackfill(opts.db, cursor, limite),
            reconstruir: (candidato) =>
              reconstruirTripBackfill({
                db: opts.db,
                logger,
                routesProjectId: backfillDistanciaProjectId,
                candidato,
              }),
            persistir: (r) => persistirBackfill(opts.db, r),
          }),
      }),
    );

    // Spec 2026-05-13 — Admin platform-wide observability dashboard
    // (costos GCP + Twilio + Workspace + uptime + capacity + forecast).
    // Auth idem otros admin/*. Feature flag OBSERVABILITY_DASHBOARD_ACTIVATED.
    const observability = buildObservabilityServices(
      {
        almacen: almacenEfimero,
        ...(config.REDIS_HOST ? { redisHost: config.REDIS_HOST } : {}),
        redisPort: config.REDIS_PORT,
        ...(config.REDIS_PASSWORD ? { redisPassword: config.REDIS_PASSWORD } : {}),
        redisTls: config.REDIS_TLS,
        ...(config.REDIS_CA_CERT ? { redisCaCert: config.REDIS_CA_CERT } : {}),
        // audit 2026-06-14 P0-D: sin fallback a un project/billing de prod
        // hardcodeado. Cuando OBSERVABILITY_DASHBOARD_ACTIVATED=true, el
        // superRefine de config.ts garantiza que ambos estén presentes; el ''
        // solo aplica con el dashboard apagado (las rutas devuelven 503 y los
        // services nunca consultan).
        billingExportTable: config.BILLING_EXPORT_TABLE ?? '',
        gcpProjectId: config.GOOGLE_CLOUD_PROJECT ?? '',
        ...(config.TWILIO_ACCOUNT_SID ? { twilioAccountSid: config.TWILIO_ACCOUNT_SID } : {}),
        ...(config.TWILIO_AUTH_TOKEN ? { twilioAuthToken: config.TWILIO_AUTH_TOKEN } : {}),
        workspaceDomain: config.GOOGLE_WORKSPACE_DOMAIN,
        workspaceImpersonateEmail: config.GOOGLE_WORKSPACE_IMPERSONATE_EMAIL,
        workspaceReaderSaEmail: config.GOOGLE_WORKSPACE_READER_SA_EMAIL,
        workspacePriceMap: {
          starter: config.GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STARTER,
          standard: config.GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STANDARD,
          plus: config.GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_PLUS,
          enterprise: config.GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_ENTERPRISE,
        },
        monthlyBudgetUsd: config.MONTHLY_BUDGET_USD,
        observabilityDashboardActivated: config.OBSERVABILITY_DASHBOARD_ACTIVATED,
      },
      logger,
    );
    app.use('/admin/observability/*', firebaseAuthMiddleware);
    app.use('/admin/observability/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/admin/observability',
      createAdminObservabilityRoutes({
        ...observability,
        logger,
      }),
    );

    // Vehículos de la empresa activa.
    app.use('/vehiculos/*', firebaseAuthMiddleware);
    app.use('/vehiculos/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/vehiculos', firebaseAuthMiddleware);
    app.use('/vehiculos', userContextMiddleware, impersonationWriteGuardMiddleware);
    // Historial de trayectos Teltonika. Misma surface multi-tenant que vehículos.
    app.use('/trayectos-teltonika/*', firebaseAuthMiddleware);
    app.use('/trayectos-teltonika/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/trayectos-teltonika', firebaseAuthMiddleware);
    app.use('/trayectos-teltonika', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/trayectos-teltonika', createTrayectosTeltonikaRoutes({ db: opts.db, logger }));

    // Booster Fleet — control del dueño. firebaseAuth + userContext preceden el mount.
    app.use('/booster-fleet/*', firebaseAuthMiddleware);
    app.use('/booster-fleet/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/booster-fleet', firebaseAuthMiddleware);
    app.use('/booster-fleet', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/booster-fleet',
      createBoosterFleetRoutes({
        db: opts.db,
        logger,
        presupuestoPuntos: config.BOOSTER_FLEET_PRESUPUESTO_PUNTOS,
        redis: almacenEfimero,
      }),
    );

    // BARH-24 — alta de viaje propio (fuera del matching).
    app.use('/viajes-propios/*', guardiaVisibilidadTransportista);
    app.use('/viajes-propios/*', firebaseAuthMiddleware);
    app.use('/viajes-propios/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/viajes-propios', guardiaVisibilidadTransportista);
    app.use('/viajes-propios', firebaseAuthMiddleware);
    app.use('/viajes-propios', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/viajes-propios',
      createViajesPropiosRoutes({
        db: opts.db,
        logger,
        routesProjectId: config.GOOGLE_CLOUD_PROJECT,
      }),
    );

    // Rutas con varias paradas (ADR-088): API del transportista, detrás de
    // RUTAS_API_ACTIVADA. Mismos middlewares que /assignments, incluida la
    // guardia de visibilidad: la ruta expone datos de cargas.
    app.use('/rutas/*', guardiaVisibilidadTransportista);
    app.use('/rutas/*', firebaseAuthMiddleware);
    app.use('/rutas/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/rutas', guardiaVisibilidadTransportista);
    app.use('/rutas', firebaseAuthMiddleware);
    app.use('/rutas', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/rutas',
      createRutasRoutes({
        db: opts.db,
        logger,
        activada: config.RUTAS_API_ACTIVADA,
        routesProjectId: config.GOOGLE_CLOUD_PROJECT,
      }),
    );

    app.route(
      '/vehiculos',
      createVehiculosRoutes({
        db: opts.db,
        logger,
        // Weather API se factura al mismo proyecto que Routes (X-Goog-User-Project).
        // Ausente → clima ambiente off (temperatura_ambiente_c siempre null).
        ...(config.GOOGLE_CLOUD_PROJECT ? { weatherProjectId: config.GOOGLE_CLOUD_PROJECT } : {}),
      }),
    );

    // Conductores de la empresa activa (carrier). D8 — solo accesible
    // desde la interfaz transportista; el conductor mismo no consume estos
    // endpoints (su surface vive en D9 driver-only).
    app.use('/conductores/*', firebaseAuthMiddleware);
    app.use('/conductores/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/conductores', firebaseAuthMiddleware);
    app.use('/conductores', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/conductores',
      createConductoresRoutes({
        db: opts.db,
        logger,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
        emailSender,
        webAppUrl: config.WEB_APP_URL,
        ...(opts.firebaseAuth ? { firebaseAuth: opts.firebaseAuth } : {}),
        // Comparte el mismo cliente Twilio que el resto de las notificaciones.
        // Ausente en dev ⇒ no se intenta; el alta no depende de esto.
        ...(opts.notify?.twilioClient ? { whatsappClient: opts.notify.twilioClient } : {}),
        ...(config.CONTENT_SID_ACTIVACION_CONDUCTOR
          ? { activacionContentSid: config.CONTENT_SID_ACTIVACION_CONDUCTOR }
          : {}),
      }),
    );

    // D9 — Driver-only auth surface. `/auth/driver-activate` NO requiere
    // firebase auth previa (el driver aún no tiene Firebase user). Otros
    // endpoints de `/auth/*` futuros podrían tenerla; por eso montamos
    // este sin middleware encima.
    //
    // T9 SEC-001 — rate-limit-pin middleware (5/15min/RUT, key
    // `rl:pin-activate:<rutCanonical>`) wireado dentro de
    // createDriverAuthRoutes vía opts.rateLimitPin. La instancia Redis
    // viene de `almacenEfimero` arriba (Postgres o Memorystore según
    // ALMACEN_EFIMERO).
    const rateLimitPin = createRateLimitPinMiddleware({
      redis: almacenEfimero,
      logger,
    });
    app.route(
      '/auth',
      createDriverAuthRoutes({
        db: opts.db,
        firebaseAuth: opts.firebaseAuth,
        logger,
        rateLimitPin,
      }),
    );

    // ADR-035 — Auth universal RUT + clave numérica para todos los roles.
    // `/auth/login-rut` NO requiere firebase auth previa (es el endpoint
    // que mint el custom token que el cliente usa para signInWithCustomToken).
    // Live siempre — el frontend decide cuándo usarlo según
    // `AUTH_UNIVERSAL_V1_ACTIVATED`. Coexiste con `/auth/driver-activate`.
    // Rate-limit propio (prefijos rl:login-rut, spec sec-rate-limit-login-rut):
    // la clave de 6 dígitos exige brute-force protection per ADR-035 Alt-3;
    // counters separados de driver-activate, misma conexión Redis.
    const rateLimitLogin = createRateLimitPinMiddleware({
      redis: almacenEfimero,
      logger,
      keyPrefix: 'rl:login-rut:',
      ipKeyPrefix: 'rl:login-rut:ip:',
    });
    app.route(
      '/auth',
      createAuthUniversalRoutes({
        db: opts.db,
        firebaseAuth: opts.firebaseAuth,
        logger,
        rateLimitLogin,
        mfaAdminPlataformaObligatorio: config.MFA_ADMIN_PLATAFORMA_OBLIGATORIO,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
      }),
    );

    // equipo-de-la-empresa — POST /auth/activar. Pre-auth por diseño: lo usa
    // alguien que todavía no tiene credencial (la está creando en este acto).
    // Límites de intentos propios y fail-closed, igual que login-rut: el
    // código es de 6 dígitos. Dos cubos: el de la IP (arriba) y el del RUT
    // (dentro de la ruta), con prefijos que no comparte ningún otro endpoint.
    app.use(
      '/auth/activar',
      createRateLimitSignupMiddleware({
        redis: almacenEfimero,
        logger,
        keyPrefix: 'rl:activar-cuenta:',
      }),
    );
    const rateLimitActivarPorRut = createRateLimitPinMiddleware({
      redis: almacenEfimero,
      logger,
      keyPrefix: 'rl:activar-cuenta-rut:',
      ipKeyPrefix: 'rl:activar-cuenta-rut:ip:',
    });
    app.route(
      '/auth',
      createAuthActivarRoutes({
        db: opts.db,
        logger,
        firebaseAuth: opts.firebaseAuth,
        rateLimitPerRut: rateLimitActivarPorRut,
      }),
    );

    // restablecer-clave-panel — POST /auth/restablecer-clave. Pre-auth por
    // diseño: quien olvidó su clave no tiene sesión. Prueba identidad con el
    // código que le emitió un platform-admin. Límites de intentos por RUT y
    // por IP, fail-closed, con cubos que no comparte ningún otro endpoint.
    app.route(
      '/auth',
      createAuthRestablecerClaveRoutes({
        db: opts.db,
        logger,
        firebaseAuth: opts.firebaseAuth,
        rateLimit: createRateLimitPinMiddleware({
          redis: almacenEfimero,
          logger,
          keyPrefix: 'rl:restablecer-clave-rut:',
          ipKeyPrefix: 'rl:restablecer-clave-rut:ip:',
        }),
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
      }),
    );

    // ADR-097 — POST /auth/restablecer-clave/codigo. Pre-auth: lo pide quien
    // olvidó su clave. Responde siempre 202 y el código viaja al correo de la
    // cuenta; los cubos por RUT y por IP son propios, fail-closed, y el del
    // RUT no se limpia con ese 202 (`LIMITES_CODIGO_RECUPERACION`).
    app.route(
      '/auth',
      createAuthRestablecerClaveCodigoRoutes({
        db: opts.db,
        logger,
        rateLimit: createRateLimitPinMiddleware({
          redis: almacenEfimero,
          logger,
          ...LIMITES_CODIGO_RECUPERACION,
          keyPrefix: 'rl:restablecer-clave-codigo-rut:',
          ipKeyPrefix: 'rl:restablecer-clave-codigo-rut:ip:',
        }),
        emailSender,
        webAppUrl: config.WEB_APP_URL,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
      }),
    );

    // Frente 4 §4 — POST /auth/activar/codigo-nuevo. Pre-auth: lo pide quien
    // no recibió su código o lo dejó vencer. Responde siempre 202; los cubos
    // por RUT y por IP son propios, fail-closed, y el del RUT no se limpia con
    // ese 202 (`LIMITES_CODIGO_NUEVO`).
    app.route(
      '/auth',
      createAuthActivarCodigoNuevoRoutes({
        db: opts.db,
        logger,
        rateLimit: createRateLimitPinMiddleware({
          redis: almacenEfimero,
          logger,
          ...LIMITES_CODIGO_NUEVO,
          keyPrefix: 'rl:activar-codigo-nuevo-rut:',
          ipKeyPrefix: 'rl:activar-codigo-nuevo-rut:ip:',
        }),
        emailSender,
        webAppUrl: config.WEB_APP_URL,
        platformAdminEmails: config.BOOSTER_PLATFORM_ADMIN_EMAILS,
        ...(opts.notify?.twilioClient ? { whatsappClient: opts.notify.twilioClient } : {}),
        ...(config.CONTENT_SID_ACTIVACION_CONDUCTOR
          ? { activacionContentSid: config.CONTENT_SID_ACTIVACION_CONDUCTOR }
          : {}),
      }),
    );

    // ADR-093 — GET/POST /auth/invitar-cuenta. Pre-auth: token de invitación
    // one-shot; la persona crea correo+clave en la UI /crear-cuenta.
    app.route(
      '/auth',
      createAuthInvitarCuentaRoutes({
        db: opts.db,
        logger,
        firebaseAuth: opts.firebaseAuth,
        rateLimit: createRateLimitSignupMiddleware({
          redis: almacenEfimero,
          logger,
          keyPrefix: 'rl:invitar-cuenta:',
        }),
      }),
    );

    // Impersonación auditada — POST /auth/impersonate (mint) + GET
    // /auth/impersonate/targets (picker). A diferencia de login-rut/
    // driver-activate (pre-auth), estos endpoints SÍ requieren que el ADMIN
    // esté autenticado (firebaseAuth + userContext, que requirePlatformAdmin
    // consume). El chain cubre el path exacto (mint) y el sub-path (targets).
    // Rate-limit per-admin-uid SOLO sobre el mint (el GET del picker es
    // read-only y no debe consumir la cuota de emisión). El guard de escritura
    // pasa directo acá (la sesión del admin no lleva impersonated_by), pero se
    // incluye para satisfacer la cobertura del gate sin excepciones.
    const rateLimitImpersonate = createRateLimitImpersonateMiddleware({
      redis: almacenEfimero,
      logger,
    });
    app.use('/auth/impersonate', firebaseAuthMiddleware);
    app.use('/auth/impersonate/*', firebaseAuthMiddleware);
    app.use('/auth/impersonate', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/auth/impersonate/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/auth/impersonate', rateLimitImpersonate);
    app.route(
      '/auth',
      createAuthImpersonateRoutes({
        db: opts.db,
        firebaseAuth: opts.firebaseAuth,
        logger,
      }),
    );

    // D7b — Sucursales del shipper. Misma surface multi-tenant que vehiculos.
    app.use('/sucursales/*', firebaseAuthMiddleware);
    app.use('/sucursales/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/sucursales', firebaseAuthMiddleware);
    app.use('/sucursales', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/sucursales', createSucursalesRoutes({ db: opts.db, logger }));

    // D6 — Compliance: documentos de vehículo + conductor + dashboard.
    app.use('/documentos/*', firebaseAuthMiddleware);
    app.use('/documentos/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route(
      '/documentos',
      createDocumentosRoutes({
        db: opts.db,
        logger,
        documentosBucket: bucketDocumentosFlotaEfectivo(
          config.NODE_ENV,
          config.FLEET_DOCUMENTS_BUCKET,
        ),
      }),
    );
    app.use('/cumplimiento', firebaseAuthMiddleware);
    app.use('/cumplimiento', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.use('/cumplimiento/*', firebaseAuthMiddleware);
    app.use('/cumplimiento/*', userContextMiddleware, impersonationWriteGuardMiddleware);
    app.route('/cumplimiento', createCumplimientoRoutes({ db: opts.db, logger }));
  } else {
    logger.warn(
      'firebaseAuth instance not provided — /me + /empresas routes disabled. Esto solo es OK en tests que no necesitan auth de usuario.',
    );
  }

  app.onError((err, c) => {
    // Una HTTPException la lanza el framework (p. ej. el validador json ante un
    // cuerpo malformado) con status y mensaje pensados para el cliente: se
    // devuelve tal cual. Pisarla con un 500 opaco escondió durante un día que
    // «Confirmar recogida» fallaba por un 400 (2026-09-14).
    if (err instanceof HTTPException) {
      logger.warn({ status: err.status, message: err.message, path: c.req.path }, 'http exception');
      return err.getResponse();
    }
    logger.error({ err }, 'unhandled error');
    return c.json({ error: 'internal_server_error' }, 500);
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  return app;
}
