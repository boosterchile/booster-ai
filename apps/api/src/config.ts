import {
  almacenEfimeroEnvSchema,
  booleanFlag,
  commonEnvSchema,
  databaseEnvSchema,
  gcpEnvSchema,
  parseEnv,
  redisEnvSchema,
} from '@booster-ai/config';
import { z } from 'zod';
import { checkCertificateBackendInvariants } from './certificate-backend-invariants.js';
import { checkGcpConfigInvariants } from './gcp-config-invariants.js';
import { checkDocumentosFlotaBucketInvariants } from './services/almacen-documentos-flota.js';
import { checkEvidenciaBucketInvariants } from './services/almacen-evidencia-entrega.js';
import { checkEmailOutboxInvariants } from './services/notifications/email-sender.js';

// `booleanFlag` (anti-footgun de z.coerce.boolean) se importa de
// `@booster-ai/config` — antes había una copia local byte-idéntica acá.

export const apiEnvSchema = commonEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend(almacenEfimeroEnvSchema.shape)
  .extend(gcpEnvSchema.shape)
  .extend({
    SERVICE_NAME: z.literal('booster-ai-api'),
    CORS_ALLOWED_ORIGINS: z.string().transform((s) => s.split(',').filter(Boolean)),
    JWT_ISSUER: z.string().default('booster-ai'),
    FIREBASE_PROJECT_ID: z.string().min(1),

    /**
     * Audiences aceptadas en el OIDC token de Cloud Run SA-to-SA.
     *
     * CSV ("https://api.boosterchile.com,https://booster-ai-api-...run.app")
     * por diseño: el api acepta ambas URLs como audience válida.
     *   - *.run.app cubre tráfico interno Cloud Run-to-Cloud Run (canónico).
     *   - api.boosterchile.com cubre callers futuros que entren por el LB
     *     público y firmen el OIDC con la URL pública como audience.
     *
     * Cada entrada debe ser una URL completa (https://...). El middleware de
     * auth chequea `claims.aud ∈ API_AUDIENCE`.
     *
     * Ver: https://cloud.google.com/run/docs/authenticating/service-to-service
     */
    API_AUDIENCE: z
      .string()
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      )
      .refine(
        (arr) => arr.length > 0 && arr.every((u) => /^https?:\/\//.test(u)),
        'API_AUDIENCE debe ser CSV de URLs (al menos una)',
      ),

    /**
     * Email del SA que está autorizado a invocar endpoints protegidos.
     * En el thin slice: el SA del whatsapp-bot.
     */
    ALLOWED_CALLER_SA: z
      .string()
      .regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/, 'SA email inválido'),

    /**
     * Credenciales Twilio para enviar templates al carrier (B.8).
     *
     * El api comparte el mismo Sender (+19383365293) que apps/whatsapp-bot —
     * ambos servicios pueden mandar mensajes desde el mismo número porque
     * Twilio identifica el sender por From + auth, no por servicio.
     *
     * TWILIO_AUTH_TOKEN viene de Secret Manager (mismo secreto que el bot).
     * Si las 3 vars no están seteadas, el dispatcher de notificaciones
     * loggea warn y skipea el envío — útil en dev y entornos donde aún
     * no se aprobaron templates.
     */
    TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[a-fA-F0-9]+$/, 'Account SID debe empezar con AC')
      .optional(),
    TWILIO_AUTH_TOKEN: z.string().min(16).optional(),
    TWILIO_FROM_NUMBER: z
      .string()
      .regex(/^\+\d+$/, 'Formato E.164 con +')
      .optional(),

    /**
     * Content SID del template aprobado para notificar al carrier que
     * llegó una nueva oferta. Viene de Twilio Content Editor tras
     * aprobación de Meta (24-48h tras submit).
     *
     * Variables esperadas (1-based):
     *   {{1}} → tracking_code
     *   {{2}} → "Origen → Destino"
     *   {{3}} → precio CLP formateado
     *   {{4}} → URL al dashboard del carrier
     *
     * Optional para permitir merge antes de la aprobación. Si está vacío,
     * el dispatcher loguea warn y skipea.
     *
     * IMPORTANTE: el preprocess trata string vacío como undefined. Cloud
     * Run / Terraform a veces pasan la env var como "" (no como ausente),
     * y `.optional()` solo cubre `undefined` — sin el preprocess, "" cae
     * al regex y mata el startup con FATAL. Lección de incidente
     * 2026-05-02 cuando un terraform apply sin -var dejó la var en "" y
     * el api revienta en boot.
     */
    CONTENT_SID_OFFER_NEW: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^HX[a-fA-F0-9]+$/, 'Debe empezar con HX seguido de hex chars')
        .optional(),
    ),

    /**
     * URL pública del frontend, usada para construir el deep-link al
     * dashboard del carrier en el template.
     */
    WEB_APP_URL: z.string().url().default('https://app.boosterchile.com'),

    /**
     * Configuración para emisión de certificados de huella de carbono
     * (P2 — packages/certificate-generator).
     *
     * CERTIFICATE_SIGNING_KEY_ID: resource ID de la KMS asymmetric key
     *   (sin :versions). Inyectado por Terraform desde
     *   google_kms_crypto_key.certificate_carbono_signing.id. Si está
     *   ausente, el wire de fire-and-forget en confirmar-entrega-viaje
     *   skipea el certificado y loggea warn (útil en dev sin KMS).
     *
     * CERTIFICATES_BUCKET: nombre del bucket GCS donde subir el PDF
     *   firmado, sidecar y cert X.509 cacheado. Reusa el bucket
     *   `documents` existente (CMEK + retention 6y).
     *
     * Ambos optional para no bloquear startup en dev. El servicio
     * emitirCertificadoViaje chequea presencia y skipea si falta.
     */
    CERTIFICATE_SIGNING_KEY_ID: z.string().min(1).optional(),
    CERTIFICATES_BUCKET: z.string().min(1).optional(),

    /**
     * Bucket GCS para adjuntos del chat shipper↔transportista (P3.a):
     * fotos subidas por los participantes durante la conversación.
     *
     * Path layout: gs://{bucket}/chat/{assignment_id}/{message_id}.jpg
     * Lifecycle: 90 días (los chats viejos no necesitan conservar fotos
     * pesadas). Sin retention lock — son adjuntos operativos, no
     * documentos legales.
     *
     * Optional para que el endpoint POST /messages funcione en dev sin
     * GCS — los mensajes tipo 'foto' devuelven 503 si el bucket no está.
     * Mensajes texto + ubicación funcionan sin esta env var.
     */
    CHAT_ATTACHMENTS_BUCKET: z.string().min(1).optional(),

    /**
     * Pub/Sub topic name para el realtime del chat (P3.b). Cada mensaje
     * insertado se publica con atributo `assignment_id`; los GET
     * /:id/messages/stream crean una subscription efímera filtrada por
     * ese atributo y consumen via SSE.
     *
     * Optional: si está ausente, POST /messages igual escribe a la DB
     * pero no publica al topic, y GET /stream devuelve 503. La UI cae
     * a polling 5s como fallback (sin perder funcionalidad, solo
     * latencia).
     */
    CHAT_PUBSUB_TOPIC: z.string().min(1).optional(),

    /**
     * Repositorio documental de transporte (ADR-070, frente F4-4a).
     *
     * TRANSPORT_DOCUMENTS_BUCKET: bucket GCS donde se archivan los documentos
     *   tributarios de terceros (Guía/Factura) bajo prefijo
     *   `transport-documents/{viajeId}/{uuid}.{ext}`. Reusa el bucket
     *   `documents` (storage.tf, retención SII 6a). Optional: si está ausente,
     *   el endpoint de subida devuelve 503 (sin GCS no se puede archivar).
     */
    TRANSPORT_DOCUMENTS_BUCKET: z.string().min(1).optional(),

    /**
     * Foto de la entrega (`.specs/foto-entrega`). Bucket GCS privado donde el
     * api guarda la foto que el conductor adjunta al confirmar, bajo
     * `entregas/{asignacionId}/{uuid}.{ext}`. En pruebas acepta `file:<dir>`
     * (disco), vetado en producción. Optional: sin él, subir responde 503 y
     * la entrega se confirma igual.
     */
    DELIVERY_EVIDENCE_BUCKET: z.string().min(1).optional(),

    /**
     * Archivos de los documentos de la flota (`.specs/archivo-documentos-flota`).
     * Bucket GCS privado; el api guarda bajo `documentos-flota/<empresa>/…` y
     * entrega cada archivo como adjunto. En pruebas acepta `file:<dir>`,
     * vetado en producción. Optional: sin él, subir responde 503.
     */
    FLEET_DOCUMENTS_BUCKET: z.string().min(1).optional(),

    /**
     * Instrucciones de retiro (spec instrucciones-retiro).
     *
     * INSTRUCCIONES_RETIRO_BUCKET: bucket GCS del QR o comprobante del lugar
     *   de retiro, bajo `instrucciones-retiro/{viajeId}/{uuid}.{ext}`. Usa
     *   `uploads_raw` (storage.tf: sin retención, borra a los 90 días), no el
     *   bucket `documents`: el PO decidió que no se retiene 6 años. Optional:
     *   si está ausente, subir o leer un archivo responde 503.
     */
    INSTRUCCIONES_RETIRO_BUCKET: z.string().min(1).optional(),

    /**
     * Pub/Sub topic name del evento `document.uploaded` (creado en
     * messaging.tf). El endpoint de subida publica acá tras persistir la fila
     * `pendiente`; el worker TED (sub-fase 4b) lo consume. Optional: si está
     * ausente, el endpoint persiste + responde 202 igual (el worker llega en
     * 4b), solo no publica el evento.
     */
    DOCUMENT_UPLOADED_TOPIC: z.string().min(1).optional(),

    /**
     * T10-21 — ranking de matching en `apps/matching-engine`
     * (`.specs/matching-engine-t10-21/spec.md`). URL *.run.app del servicio
     * (también es la audience del ID token).
     *   - VIA_MICROSERVICE=true: el ranking que decide las offers es remoto
     *     (timeout 3 s, fallback local ante error).
     *   - SHADOW=true (y VIA=false): decide local y compara contra el remoto
     *     tras el commit.
     * Ambos OFF por default. Cualquiera ON exige la URL (invariante abajo).
     */
    /**
     * ADR-095 — formas de asignar que el generador puede elegir al publicar,
     * además de la automática, separadas por coma (`elijo_yo`). Vacío por
     * defecto: el PO enciende cada forma (decisión 1 de
     * `.specs/asignacion-el-generador-elige` §9).
     */
    ASIGNACION_FORMAS_ACTIVAS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.enum(['elijo_yo', 'pido_ofertas', 'directa']))),
    MATCHING_ENGINE_URL: z.string().url().optional(),
    MATCHING_VIA_MICROSERVICE: booleanFlag(false),
    MATCHING_SHADOW: booleanFlag(false),

    /**
     * T10-21 — extracción del canal WhatsApp a `apps/notification-service`
     * (`.specs/notification-service-t10-21/spec.md`). Topic `notification-events`.
     *   - VIA_MICROSERVICE=true: el api publica y el servicio entrega.
     *   - SHADOW=true (y VIA=false): el api entrega directo Y publica en sombra;
     *     el servicio compara hashes sin enviar.
     * Ambos OFF por default = envío directo de siempre. Cualquiera ON exige
     * el topic (invariante abajo).
     */
    NOTIFICATION_EVENTS_TOPIC: z.string().min(1).optional(),
    NOTIFICATIONS_VIA_MICROSERVICE: booleanFlag(false),
    NOTIFICATIONS_SHADOW: booleanFlag(false),

    /**
     * Cierre flexible (ADR-070 / spec O-7). Si `true`, una orden requiere ≥1
     * documento subido para transicionar a `entregado` (independiente del
     * estado de extracción). Solo aplica a órdenes creadas en/después de
     * `REQUIRE_DOCUMENT_TO_CLOSE_SINCE`; las legacy/en-curso quedan exentas.
     * Default `true` (O-7 resuelta 2026-06-18). `booleanFlag` (no
     * `z.coerce.boolean()` — footgun, memoria Redis TLS 2026-06).
     */
    REQUIRE_DOCUMENT_TO_CLOSE: booleanFlag(true),

    /**
     * Fecha de corte ISO (YYYY-MM-DD) del cierre flexible: el guard de
     * `REQUIRE_DOCUMENT_TO_CLOSE` solo aplica a órdenes con `creado_en >=`
     * esta fecha. Sin esta var, el guard NO se aplica (las órdenes quedan
     * exentas) aunque el flag esté ON — defensa contra bloquear viajes en
     * ruta antes de definir el corte del rollout.
     */
    REQUIRE_DOCUMENT_TO_CLOSE_SINCE: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'REQUIRE_DOCUMENT_TO_CLOSE_SINCE debe ser ISO date YYYY-MM-DD')
      .optional(),

    /**
     * Si `true`, el cierre exige al menos un documento `decodificado` (no solo
     * subido). Default `false` (spec invariante): el TED es enriquecimiento, no
     * condición de cierre. El worker decodificador llega en 4b.
     */
    REQUIRE_TED_DECODE: booleanFlag(false),

    /**
     * VAPID keys para Web Push (P3.c). Generadas con
     * `npx web-push generate-vapid-keys` post-deploy y subidas a Secret
     * Manager. La pública se sirve via GET /webpush/vapid-public-key
     * (público, sin auth) para que el cliente subscribe; la privada
     * SOLO la usa el api para firmar el JWT Authorization que va al push
     * service del browser.
     *
     * Optional: sin estas, POST /me/push-subscription devuelve 503 y los
     * mensajes nuevos NO disparan push notif (los mensajes igual se
     * insertan en DB y los SSE viewers los reciben).
     */
    WEBPUSH_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
    WEBPUSH_VAPID_PRIVATE_KEY: z.string().min(1).optional(),
    /**
     * Subject del JWT VAPID (mailto: o https://). El push service usa
     * esto para contactar al sender si hay abuso. Default vendor-neutral.
     */
    WEBPUSH_VAPID_SUBJECT: z.string().default('mailto:soporte@boosterchile.com'),

    /**
     * Content SID del template Twilio `chat_unread_v1` para el fallback
     * WhatsApp del chat (P3.d). Notify-only: no hay bot bidireccional;
     * el sistema de registro es el chat in-app. Variables (1-based):
     *   {{1}} → tracking_code
     *   {{2}} → sender_name (display name del que escribió)
     *   {{3}} → message_preview (primeros ~80 chars o "📷 foto"/"📍 ubicación")
     *   {{4}} → URL al chat (deep-link `/app/chat/{assignmentId}`)
     *
     * Optional: sin SID el cron skipea. Push (P3.c), SSE/polling (P3.b) y
     * REST cubren el path real; WhatsApp no es requisito de operación.
     */
    CONTENT_SID_CHAT_UNREAD: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^HX[a-fA-F0-9]+$/, 'Debe empezar con HX seguido de hex chars')
        .optional(),
    ),

    /**
     * Content SID del template Twilio `tracking_link_v1` (Phase 5 PR-L3).
     * Body: "Tu carga {{1}} ya tiene transportista" + URL con {{4}} =
     * token UUID v4. Variables (1-based):
     *   {{1}} → tracking_code
     *   {{2}} → origin region label (ej. "Metropolitana")
     *   {{3}} → destination region label (ej. "Coquimbo")
     *   {{4}} → public tracking token (UUID v4 opaco)
     *
     * Optional. Mientras Meta aprueba el template (submitted 2026-05-10,
     * SID HXac1ef21ed9423258a2c38dad02f31e41), notify-tracking-link
     * loggea warn y skipea sin afectar el flow de aceptar oferta.
     */
    CONTENT_SID_TRACKING: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^HX[a-fA-F0-9]+$/, 'Debe empezar con HX seguido de hex chars')
        .optional(),
    ),

    /**
     * SA email autorizado a invocar /admin/jobs/* (P3.d Cloud Scheduler
     * cron de fallback WhatsApp). Cloud Scheduler firma OIDC con este SA;
     * el middleware valida claims.email === este valor.
     *
     * Optional para no requerirlo en dev. Si está ausente, los endpoints
     * /admin/jobs/* devuelven 503 disabled.
     */
    INTERNAL_CRON_CALLER_SA: z
      .string()
      .regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/, 'SA email inválido')
      .optional(),

    /**
     * Content SID del template Twilio `safety_alert_v1` (fan-out de eventos de
     * seguridad al transportista). Vacío → WhatsApp se skipea y la alerta sale
     * solo por push (la feature no depende de la aprobación de Meta).
     */
    CONTENT_SID_SAFETY_ALERT: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^HX[a-fA-F0-9]+$/, 'Debe empezar con HX seguido de hex chars')
        .optional(),
    ),

    /**
     * Plantilla `activacion_conductor_v2` — el WhatsApp con el que el conductor
     * activa su cuenta (botón al enlace con su RUT embebido). SIN PIN — opción A
     * del PO (2026-08-03): Meta rechazó la v1 con PIN en el body (los OTP solo
     * pueden ir en *Authentication*, que es de formato fijo) — ver
     * docs/runbooks/load-content-sids.md.
     *
     * **Opcional a propósito**: ausente ⇒ no se intenta el envío y queda un
     * `warn`. Entra no-montada por `content_sid_ready` (Terraform) hasta que
     * Meta apruebe y se cargue el valor real — un placeholder montado tumbaba
     * el arranque del api (INC-2026-06-19).
     */
    CONTENT_SID_ACTIVACION_CONDUCTOR: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^HX[a-fA-F0-9]+$/, 'Debe empezar con HX seguido de hex chars')
        .optional(),
    ),

    /**
     * SA email que firma el OIDC de la push subscription de safety-events
     * (Pub/Sub → POST /internal/safety-events). El endpoint valida
     * claims.email === este valor. Optional en dev (sin él, el endpoint
     * rechaza todo por falta de caller autorizado).
     */
    SAFETY_PUSH_CALLER_SA: z
      .string()
      .regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/, 'SA email inválido')
      .optional(),

    /**
     * GCP project ID — Cloud Run lo setea automáticamente en runtime.
     * Usado para:
     *   - Vertex AI Gemini endpoint (ADR-037, coaching IA post-entrega).
     *   - Header X-Goog-User-Project en Routes API via ADC (ADR-038).
     *
     * Default-required en producción; optional acá porque en tests/dev
     * locales puede no estar definido (los flows caen al fallback
     * determinístico automáticamente sin generar error).
     */
    GOOGLE_CLOUD_PROJECT: z.string().min(1).optional(),
    /**
     * T10-24 / ADR-012 Capa 2 — dataset BigQuery del observatorio urbano
     * (`observatory`, Terraform). Ausente: el export y el endpoint admin del
     * observatorio responden "no configurado" (skip / 503).
     */
    BIGQUERY_OBSERVATORY_DATASET: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string()
        .regex(/^[A-Za-z0-9_]+$/)
        .optional(),
    ),

    /**
     * Feature flag para activar pricing v2 (ADR-030 + ADR-031).
     *
     * Default por entorno (ADR-031 §2):
     *   - production → `true` (activación inmediata para el primer carrier)
     *   - dev/test/staging → `false` (preservar tests existentes)
     *
     * Comportamiento cuando es `false`:
     *   - `liquidarTrip()` retorna `skipped_flag_disabled` sin tocar BD.
     *   - El cron mensual de cobro de membresías no factura.
     *
     * Comportamiento cuando es `true`:
     *   - El service evalúa carrier_memberships + consent T&Cs v2 antes
     *     de emitir cualquier cobro. Sin consent firmado, las liquidaciones
     *     quedan en `pending_consent`.
     *   - Con consent firmado, la liquidación queda en `lista_para_dte`
     *     (auditable, válida contablemente). Booster ya no emite DTE
     *     (ADR-069 supersede ADR-024): el estado es contable, no tributario.
     *
     * Override explícito: setear `PRICING_V2_ACTIVATED=false` en Cloud Run
     * env revierte la activación en segundos sin tocar BD ni código.
     */
    PRICING_V2_ACTIVATED: booleanFlag(process.env.NODE_ENV === 'production'),

    /**
     * ADR-079 §6 — modelo comercial v3: comisión al generador por modalidad
     * de carga, tasa congelada al publicar, liquidación v3. `false` en TODOS
     * los entornos: se enciende solo con env var explícita en Cloud Run
     * (Terraform), después de publicar los T&C v3 (ADR-079 Acciones §7).
     * Con `false`, publicar no congela tasa y liquidar sigue en v2.
     */
    PRICING_V3_ACTIVATED: booleanFlag(false),

    /**
     * ADR-080 §5 — mandato de cobro: Booster cobra al generador y libera al
     * transportista contra recepción conforme. Default OFF en todos los
     * entornos (modo conector). Encenderlo exige las seis precondiciones de
     * ADR-080 §6 con evidencia (`.specs/mandato-de-cobro/activacion.md`).
     */
    MANDATO_COBRO_ACTIVATED: booleanFlag(false),

    /**
     * ADR-080 §6.3 — tope del float de terceros (caja propia de Booster
     * adelantada al transportista antes del cobro). 0 por omisión: sin
     * decisión escrita del PO, Booster no adelanta caja propia y toda
     * liberación previa al cobro se rechaza con `tope_float_excedido`.
     */
    MANDATO_COBRO_FLOAT_MAXIMO_CLP: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.coerce.number().int().min(0).default(0),
    ),

    /**
     * ADR-079 §4 — clave de la API v3 de la CMF para el valor UF del día
     * (secret `cmf-api-key`). Ausente, vacía o con el placeholder
     * `ROTATE_ME_…` de Terraform cuenta como no configurada: el valor UF se
     * toma solo del respaldo SII.
     */
    CMF_API_KEY: z.preprocess(
      (v) =>
        typeof v === 'string' && (v.trim() === '' || v.startsWith('ROTATE_ME_')) ? undefined : v,
      z.string().min(1).optional(),
    ),

    /**
     * Feature flag para activar factoring v1 / "Booster Cobra Hoy"
     * (ADR-029 + ADR-032). Default `false` en TODOS los entornos
     * (vuelve al default seguro de ADR-030 §1; decisión PO 2026-06-10,
     * spec fix-factoring-exposicion-y-flag): mover dinero requiere
     * opt-in explícito del operador — `FACTORING_V1_ACTIVATED=true` en
     * el env del Cloud Run `api` (vía infrastructure/compute.tf), no
     * activación implícita por NODE_ENV.
     *
     * Cuando es `false`:
     *   - `cobraHoy()` retorna `skipped_flag_disabled`.
     *   - Los GET de cobra-hoy responden 200 `{enabled:false, items:[]}`.
     *   - El POST responde 403 `{error:'feature_disabled'}`.
     *   - La UI avisa que el pronto pago todavía no está activo.
     *
     * Cuando es `true`:
     *   - Endpoints operan pero requieren que el shipper tenga
     *     `shipper_credit_decisions.approved=true` vigente. Sin
     *     decisión aprobada → 422 `shipper_no_aprobado`.
     *   - El partner factoring real (Toctoc/Mafin/Increase/Cumplo)
     *     queda diferido — adelantos quedan en `solicitado` hasta
     *     integración del partner.
     */
    FACTORING_V1_ACTIVATED: booleanFlag(false),

    /**
     * Allowlist de emails con acceso a endpoints `/admin/cobra-hoy/*`
     * (operadores de Booster Chile SpA, no admins de empresa carrier).
     *
     * Formato CSV: `dev@boosterchile.com,contacto@boosterchile.com`. El
     * helper `requirePlatformAdmin` compara `userContext.user.email` ∈
     * lista; sin match → 403 `forbidden_platform_admin`.
     *
     * Alineado con el Workspace group `admins@boosterchile.com` creado
     * en el sprint IaC hardening (handoff 2026-05-09). Por simpleza
     * mantenemos la fuente de verdad en config (ENV), no en BD ni en
     * custom claims Firebase — son 1-2 humanos hasta TRL 10.
     *
     * Default vacío para que ningún entorno tenga acceso accidental.
     * Cloud Run prod debe setear esta var explícitamente.
     */
    /**
     * ADR-033 — Activa el algoritmo de matching v2 (multi-factor con
     * awareness de empty-backhaul). Default `false` en todos los
     * entornos durante rollout inicial.
     *
     * Cuando `false`: el orquestador usa el scoring v1 capacity-only.
     * Cuando `true`: el orquestador hace lookups adicionales (trips
     * activos del carrier, histórico 7d, ofertas 90d, tier) y usa
     * `scoreCandidateV2`. Ambos algoritmos coexisten — flag flip es
     * reversible sin redeploy.
     *
     * Rollout plan:
     *   1. PRs 1-4 mergeados con flag=false default.
     *   2. Backtest sobre 30d de staging — si delta favorable, flag=true en staging por 7d.
     *   3. Si métricas siguen estables, flag=true en prod.
     */
    MATCHING_ALGORITHM_V2_ACTIVATED: booleanFlag(false),

    /**
     * ADR-090, spec matching-desde-la-carga parte 2 — qué elegibilidad decide
     * a qué empresas se ofrece una carga.
     *   - `vigente` (default): un vehículo activo con capacidad para el peso.
     *   - `sombra`: decide el vigente; la elegibilidad por carga (carrocería
     *     y configuraciones con arrastre; el volumen solo avisa) se calcula al lado y la
     *     diferencia queda en el log `matching: elegibilidad por carga` y en
     *     la métrica `matching_elegibilidad_comparaciones_total`.
     *   - `activa`: decide la elegibilidad por carga.
     * Pasar a `activa` es una activación en producción: la decide el PO.
     */
    MATCHING_ELEGIBILIDAD_MODO: z.enum(['vigente', 'sombra', 'activa']).default('vigente'),

    /**
     * ADR-035 (Wave 4) — Feature flag para activar el flow universal
     * RUT + clave numérica en `/login`.
     *
     * Cuando `false` (default): `/login` muestra el form email/password
     * legacy. `/auth/login-rut` queda live pero el frontend no lo usa.
     *
     * Cuando `true`: `/login` muestra el selector de tipo de usuario +
     * form RUT+clave. `/login/conductor` redirige a `/login?tipo=conductor`.
     *
     * Rollout:
     *   1. PR 1 (backend foundation, este branch): flag=false default.
     *      Endpoint vivo, sin uso desde UI.
     *   2. PR 2 (frontend selector): flag=false default. Smoke staging
     *      con flag=true. Si OK, flag=true en prod.
     *   3. PR 3 (migración 30d): forzar rotación al login siguiente.
     */
    AUTH_UNIVERSAL_V1_ACTIVATED: booleanFlag(false),

    /**
     * ADR-036 (Wave 5) — Feature flag para wake-word "Oye Booster" en
     * el conductor. Default OFF. Cuando `true`:
     *   - La card "Activación por voz" en /app/conductor/configuracion
     *     es activa (toggle real, no "próximamente").
     *   - El usuario puede opt-in para que su PWA escuche el wake-word
     *     "Oye Booster" cuando el vehículo está detenido.
     *
     * El listener Porcupine es on-device (WASM); el audio del wake-word
     * NO sale del teléfono. Solo cuando se detecta la frase, el audio
     * del comando subsecuente se envía a Booster para procesar.
     *
     * Rollout: false en prod hasta que el modelo custom
     * `oye-booster-cl.ppn` esté entrenado con voces chilenas (Wave 5 PR 2).
     */
    WAKE_WORD_VOICE_ACTIVATED: booleanFlag(false),

    /**
     * ADR-036 / T10-22 — Picovoice Porcupine. Se entregan a la PWA en
     * runtime por `GET /me/wake-word`, así el wake-word se activa sin
     * rebuild de la web. La clave sale de Secret Manager
     * (`picovoice-access-key`, wake-word.tf); su placeholder `ROTATE_ME_`
     * cuenta como ausente en la ruta. "" se trata como ausente (Cloud Run
     * pasa env vacías como "").
     */
    PICOVOICE_ACCESS_KEY: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().optional(),
    ),
    /** URL del modelo de la keyword custom `oye-booster-cl.ppn`. */
    WAKE_WORD_KEYWORD_URL: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().url().optional(),
    ),
    /** URL del modelo de parámetros en español `porcupine_params_es.pv`. */
    WAKE_WORD_MODEL_URL: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().url().optional(),
    ),
    /** Sensibilidad de Porcupine, 0..1. Más alta = más detecciones y más falsos positivos. */
    WAKE_WORD_SENSITIVITY: z.coerce.number().min(0).max(1).default(0.5),

    /**
     * T10-23 (ADR-012 Capa 1) — eco-routing en tiempo real. ON: cada posición
     * de un viaje recogido evalúa congestión y, con alternativa material,
     * persiste la sugerencia y la empuja al conductor por Web Push. Default
     * OFF hasta validar en staging (ADR-083) y con un viaje real.
     */
    ECO_ROUTING_REALTIME_ACTIVATED: booleanFlag(false),

    /**
     * Rutas con varias paradas (ADR-088, plan de ruta-parada-servicio §2) —
     * API del transportista bajo `/rutas`. OFF: todo responde 404. Se enciende
     * junto con la web (parte 6), el seguimiento con paradas (parte 7) y el
     * reparto de huella (ADR-089): la spec §7 y §11-1 piden que salgan juntos.
     * Encenderla es una activación en producción y la decide el PO.
     */
    RUTAS_API_ACTIVADA: booleanFlag(false),

    /**
     * El export del observatorio manda la presentación de cada viaje
     * (`.specs/observatorio-por-presentacion` §3). Terraform la calcula desde
     * el esquema de `observatory.viajes`: es `true` solo cuando la columna
     * existe, porque un load job falla con un campo que la tabla no tiene.
     */
    OBSERVATORIO_PRESENTACION_ACTIVADA: booleanFlag(false),

    /**
     * Puntos de telemetría que el panel de Booster Fleet puede leer en una
     * consulta (`.specs/booster-fleet-ventana-completa` §4.2). Un camión
     * genera unos 25.000 por semana: 400.000 cubren 16 camiones con sus 7
     * días. Sobre eso el panel recorta parejo por vehículo y lo declara.
     */
    BOOSTER_FLEET_PRESUPUESTO_PUNTOS: z.coerce.number().int().positive().default(400_000),

    /**
     * T10 SEC-001 Sprint 2b (sec-001-cierre §3 H1.2 + §7.5 feature flag
     * rollback) — gating del flow signup-request → admin-approval.
     *
     * Cuando `true`: admin UI muestra la lista de signup-requests pendientes
     * y los endpoints `POST /admin/signup-requests/:id/{approve,reject}`
     * procesan normalmente.
     *
     * Cuando `false` (default): admin UI muestra "Coming soon" banner; los
     * endpoints admin retornan `503 service_unavailable` con
     * `code: signup_flow_disabled`. El endpoint público
     * `POST /api/v1/signup-request` sigue aceptando solicitudes (NO se gate
     * por este flag — las solicitudes se acumulan en `solicitudes_registro`
     * pero no se procesan hasta flip ON).
     *
     * Rollback path per spec §7.5: si SC-1.2.1 falla post-deploy pero la
     * Terraform IdP flip (T11) ya está aplicada, flip este flag a false
     * inhabilita el approve flow; las solicitudes nuevas siguen siendo
     * aceptadas (UX no-rota) pero quedan pending hasta fix + flip ON. SLA
     * target fix: 4h.
     */
    SIGNUP_REQUEST_FLOW_ACTIVATED: booleanFlag(false),

    /**
     * Impersonación auditada — gate del endpoint `POST /auth/impersonate`
     * (platform-admin actúa como cualquier usuario no-admin, con escritura
     * acotada a empresas `es_usuario_prueba` vía el impersonation-write-guard).
     *
     * Default `false` (opt-in explícito del PO en Terraform). Con el flag OFF,
     * el endpoint responde `503 feature_disabled` — no existe superficie de
     * impersonación en prod hasta activación deliberada. El guard de escritura
     * y la propagación de `impersonated_by` son inertes sin tokens de
     * impersonación emitidos, así que mergear con el flag OFF es 0-impacto.
     */
    IMPERSONATION_V1_ACTIVATED: booleanFlag(false),

    /**
     * `.specs/mfa-admin-plataforma` — con `true`, `requirePlatformAdmin` exige
     * que el ID token traiga `firebase.sign_in_second_factor` (403
     * `mfa_requerido` si no) y `POST /auth/login-rut` rechaza a quien tiene
     * acceso al panel (403 `admin_plataforma_usa_correo`).
     *
     * Default `false` en todos los entornos: se enciende con
     * `var.mfa_admin_plataforma_obligatorio` (Terraform) solo después de que
     * cada admin se enroló (`docs/runbooks/mfa-admin-plataforma.md`). Apagarlo
     * es la salida de emergencia si alguien queda fuera.
     */
    MFA_ADMIN_PLATAFORMA_OBLIGATORIO: booleanFlag(false),

    /**
     * SEC-001 hotfix (`.specs/sec-001-empresa-onboarding-gate-hotfix/`) —
     * KILL SWITCH para self-service company onboarding.
     *
     * `POST /empresas/onboarding` permite a cualquier usuario Firebase
     * autenticado crear users+empresa+membership `dueno` SIN gate de
     * aprobación (vector de auto-promoción a dueño verificado vivo en prod
     * 2026-05-29). Mientras el flujo aprobación→dueño se rediseña
     * (`.specs/_followups/onboarding-flow-redesign.md`), este flag cierra
     * el self-service.
     *
     * **Estado seguro = OFF (default false).** Flag-ON es INSEGURO en prod:
     * reabre el agujero. No es un toggle operacional rutinario — solo el
     * rediseño futuro lo activa deliberadamente una vez exista un camino
     * gateado. Rollback de un bug en el gate = revert del PR, NO flag-ON.
     * Alta de pilotos durante la ventana cerrada = provisioning manual.
     *
     * Defensa en profundidad: `onboardEmpresa` (service layer) también
     * rechaza `authorizedBy='self_service'` cuando este flag está OFF, así
     * un futuro caller no puede auto-provisionar saltándose el gate de ruta.
     */
    EMPRESA_SELF_ONBOARDING_ENABLED: booleanFlag(false),

    /**
     * onboarding-flow-redesign Fase 1 (T1.4) — KILL SWITCH del path de
     * onboarding **provisionado por admin** (token one-shot).
     *
     * Gatea el camino NUEVO: prospecto solicita → admin aprueba (emite token) →
     * el dueño completa `/empresas/onboarding-admin` consumiendo ese token.
     * Distinto de `EMPRESA_SELF_ONBOARDING_ENABLED`, que gatea el path VIEJO
     * self-service (auto-promoción a dueño sin gate) y debe quedar OFF para
     * siempre (SEC-001). Son flags independientes a propósito: encender este
     * NO enciende aquél.
     *
     * **Estado seguro = OFF (default false).** Con OFF: `approveSignupRequest`
     * mantiene el comportamiento viejo (precrea el row, sin emitir token) y la
     * ruta `/empresas/onboarding-admin` responde 403. Así cada commit de la
     * Fase 1 es deployable sin dejar aprobados en limbo (review P0-4) y el
     * rollback es flip-a-OFF, no revert coordinado.
     *
     * Flip a ON: solo cuando T1.1–T1.8 estén verdes + sign-off del
     * security-auditor sobre el predicado/token. Se setea vía env del Cloud Run
     * (Terraform) + redeploy.
     */
    ADMIN_PROVISIONED_ONBOARDING_ENABLED: booleanFlag(false),

    /**
     * onboarding-flow-redesign T1.3 — secreto de firma HMAC del token one-shot
     * de onboarding (lib `services/onboarding-token.ts`). Viene de Secret Manager
     * (env en Cloud Run). **Opcional**: solo se requiere cuando
     * `ADMIN_PROVISIONED_ONBOARDING_ENABLED` está ON; con el flag OFF no se emite
     * ningún token. La lib exige >=32 bytes (fail-closed): un secreto ausente/débil
     * hace que el approve gateado falle en vez de emitir tokens forjables.
     */
    ONBOARDING_TOKEN_SIGNING_SECRET: z.string().min(32).optional(),

    /**
     * API key de Resend — primera infraestructura de correo de la plataforma
     * (`conductor-activacion-correo`). Viene de Secret Manager vía env en
     * Cloud Run.
     *
     * **Opcional a propósito**: ausente ⇒ `crearEmailSender` devuelve el
     * `LoggingEmailSender`, que registra el correo que habría salido y sigue.
     * Un correo caído nunca puede voltear un alta de conductor ya consumada.
     * El arranque avisa por `warn` para que la degradación no sea silenciosa.
     */
    RESEND_API_KEY: z.string().min(8).optional(),

    /**
     * Remitente de los correos salientes (decisión PO 2026-11-16: canónico
     * global `contacto@boosterchile.com`). El dominio debe estar verificado
     * en Resend (registros DNS) o el proveedor rechaza el envío con 422.
     */
    EMAIL_FROM: z.string().min(3).default('Booster <contacto@boosterchile.com>'),

    /**
     * Buzón en disco para las pruebas E2E (`.specs/frente4-alta-primer-viaje`):
     * presente ⇒ cada correo se guarda como archivo en esta carpeta y no sale.
     * Vetado en producción (`checkEmailOutboxInvariants`).
     */
    EMAIL_OUTBOX_DIR: z.string().min(1).optional(),

    /**
     * onboarding-flow-redesign T1.3 — TTL del token one-shot, en horas. Default
     * 72h (3 días) como valor inicial razonable; el valor definitivo (OQ1) se
     * ratifica en el gate de Cierre Fase 1 con el security-auditor. Tunable por
     * env sin tocar código. TTL más corto = ventana de replay menor; más largo =
     * mejor UX si la aprobación del admin tarda.
     */
    ONBOARDING_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(72),

    /**
     * medicion-huella-segmento Task 8 — radio (metros) del geofence del origen
     * que sugiere "confirmar recogida" en la PWA del conductor. Default 150 m
     * (spec: cubre el error típico de GPS urbano + el largo de un camión en
     * andén sin abarcar la cuadra vecina). Tunable por env sin tocar código;
     * lo consume `services/geofence-origen.ts` vía el caller (función pura).
     */
    GEOFENCE_RADIUS_M: z.coerce.number().int().positive().default(150),

    /**
     * viaje-por-fases §3.1 — radio (metros) alrededor del destino dentro del
     * cual una entrega confirmada tiene evidencia de posición, y dentro del
     * cual se activa «Confirmar entrega» para el conductor. Más amplio que el
     * del origen: los patios de recepción son grandes y el destino geocodificado
     * suele caer en la puerta de la calle.
     */
    GEOFENCE_ENTREGA_RADIUS_M: z.coerce.number().int().positive().default(300),

    /**
     * editar-anular-cargas §6.14 — cada cuántos minutos se le recuerda a la
     * transportista una solicitud de cambio sin responder. El job corre cada
     * 15 min (infrastructure/cambio-carga.tf); este valor decide cuáles toca.
     */
    CAMBIO_RECORDATORIO_INTERVALO_MIN: z.coerce.number().int().positive().default(60),

    /**
     * SEC-001 boundary-closure T9 (SC-G5, ADR-057) — modo destructivo del
     * reaper de cuentas IdP inertes.
     *
     * **Estado seguro = OFF (default false) = dry-run.** Con el flag OFF el job
     * `/admin/jobs/reap-inert-idp-accounts` solo loguea/cuenta lo que haría; NO
     * deshabilita ni borra cuentas. Flag-ON habilita disable-before-delete real.
     *
     * Control server-side a propósito (NO por el request del scheduler): una
     * credencial filtrada del scheduler no puede disparar mutaciones. Activar
     * requiere el **gate de primer run destructivo** (dry-run revisado +
     * sign-off PO) y se setea vía env del Cloud Run (Terraform) + redeploy.
     */
    REAPER_DESTRUCTIVE: booleanFlag(false),

    /**
     * W1.5 (runbook activación onboarding, onboarding-flow-redesign T1.7) —
     * modo destructivo del reaper de usuarios Firebase huérfanos del
     * onboarding admin-provisioned (`POST /admin/jobs/reap-orphan-onboarding-firebase`).
     *
     * **Estado seguro = OFF (default false) = dry-run.** Con el flag OFF el
     * job solo loguea/cuenta lo que borraría; NO llama `auth.deleteUser` ni
     * marca filas. Mismo patrón que `REAPER_DESTRUCTIVE` (control
     * server-side, no por el request del scheduler): una credencial filtrada
     * del scheduler no puede disparar borrados.
     *
     * NOTA: a diferencia de `REAPER_DESTRUCTIVE`, esta env var aún NO está
     * cableada en `infrastructure/compute.tf` (mismo patrón de precedente:
     * el flip requiere un apply dedicado cuando el gate esté listo — ver
     * runbook `docs/corfo/hito-2/runbook-activacion-onboarding.md`).
     */
    ONBOARDING_ORPHAN_REAPER_DESTRUCTIVE: booleanFlag(false),

    /**
     * T3 SEC-001 (sec-001-cierre §3 round 4 P1-R4-4 + P0-4) — gating del
     * fail-closed startup cuando `runMigrations` falla.
     *
     * Cuando `true`: si `runMigrations` (drizzle migrate + recovery
     * out-of-order) lanza, el server ABORTA el startup (process exits
     * != 0). Cloud Run no rutea tráfico a la revision. Fail-closed.
     *
     * Cuando `false` (default Sprint 1 prod): si falla, loguea ERROR
     * pero continúa el startup. El error queda en Cloud Logging para
     * post-mortem pero NO mata el server (legacy behavior).
     *
     * Rollout (per spec §T3 acceptance):
     *   1. Sprint 1 (este PR): default false en prod. Staging Cloud Run
     *      = true *cuando exista* (gap: no hay staging GCP hoy, per
     *      release.yml:60-65; documentado en docs/qa/migration-ordering.md).
     *   2. Sprint 2: flip prod a true cuando entren Drizzle migrations
     *      nuevas (demo_accounts, signup_requests) — ahí el fail-closed
     *      protege contra outage por migration broken.
     */
    STRICT_MIGRATION_ORDERING: booleanFlag(false),

    /**
     * Dashboard de observabilidad (`/app/platform-admin/observability`).
     *
     * Cuando true: el router `/admin/observability/*` está activo y la UI
     * muestra la sección en sidebar. Cuando false: endpoints retornan
     * 503 `feature_disabled` y la UI oculta el link.
     *
     * Default: true (decisión PO 2026-05-13). El flag existe para rollback
     * rápido si algo sale mal post-deploy.
     */
    OBSERVABILITY_DASHBOARD_ACTIVATED: booleanFlag(true),

    /**
     * BigQuery dataset que contiene el billing export.
     * Formato `{project}.{dataset}.{table_prefix}`. La tabla específica
     * (`gcp_billing_export_v1_*`) se infiere del billing account id.
     *
     * Habilitado 2026-05-13 vía consola Cloud Billing → Export. Datos
     * empiezan a propagar ~24-48h post-habilitación.
     *
     * Sin default (audit 2026-06-14 P0-D): el valor contiene el billing
     * account id real y NO debe vivir en el repo. Se inyecta por env var
     * desde Terraform. Required cuando OBSERVABILITY_DASHBOARD_ACTIVATED=true
     * (ver superRefine al final del schema).
     */
    BILLING_EXPORT_TABLE: z.string().min(1).optional(),

    /**
     * Dominio Google Workspace gestionado por Booster. Usado por el
     * Admin SDK (Domain-Wide Delegation) para listar seats + licenses.
     *
     * Vacío → tab "Workspace" del dashboard muestra "no configurado".
     */
    GOOGLE_WORKSPACE_DOMAIN: z.string().default(''),

    /**
     * Email del admin del Workspace que se impersona via Domain-Wide
     * Delegation para llamar al Admin SDK. Required cuando
     * GOOGLE_WORKSPACE_DOMAIN está seteado — sin esto la SA no puede
     * actuar en nombre del dominio. Default vacío → adapter no se carga
     * y la tab Workspace muestra "available=false".
     */
    GOOGLE_WORKSPACE_IMPERSONATE_EMAIL: z.string().default(''),

    /**
     * Email completo del SA dedicado al Workspace reader. El SA del
     * Cloud Run impersona esta SA via IAM Credentials `signJwt` (zero-
     * key, cumple `iam.disableServiceAccountKeyCreation` org policy).
     * Default vacío → adapter no se carga, UI degrada a "available=false".
     */
    GOOGLE_WORKSPACE_READER_SA_EMAIL: z.string().default(''),

    /**
     * Precios USD/mes/seat de planes Google Workspace. Google NO expone
     * estos precios via API; el PO los actualiza vía Terraform var cuando
     * Google los cambia. El dashboard multiplica seats × precio.
     *
     * Defaults a 2026-Q2 list price (Business Starter $6, Standard $12,
     * Plus $18, Enterprise $30). Ajustar si hay descuento contractual.
     */
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STARTER: z.coerce.number().default(6),
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STANDARD: z.coerce.number().default(12),
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_PLUS: z.coerce.number().default(18),
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_ENTERPRISE: z.coerce.number().default(30),

    /**
     * Budget USD/mes contra el cual se compara el spend del mes en curso.
     * Visible como barra de progreso en el tab Forecast del dashboard.
     * Default $1000/mes — overrideable via Terraform var.monthly_budget_usd
     * que ya existe en variables.tf desde ADR-034.
     */
    MONTHLY_BUDGET_USD: z.coerce.number().default(1000),

    /**
     * ADR-033 §1 — Pesos custom para los componentes del scoring v2.
     * JSON con shape `{ capacidad: number; backhaul: number;
     * reputacion: number; tier: number }`. Suma debe ser ≈ 1.0
     * (validado runtime por validateWeights).
     *
     * Si la env var está vacía o malformada → se usan
     * `DEFAULT_WEIGHTS_V2` (0.40/0.35/0.15/0.10). Errores de parsing
     * loggean WARN y no rompen el startup — preferimos fallback a
     * defaults conocidos antes que crashear.
     *
     * Útil para A/B testing de pesos post-launch sin redeploy.
     */
    MATCHING_V2_WEIGHTS_JSON: z.string().default(''),

    BOOSTER_PLATFORM_ADMIN_EMAILS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean),
      ),

    /**
     * Bucket GCS público para assets editables vía Site Settings Editor
     * (logos, favicons). Read público (CDN), write restringido al SA del
     * Cloud Run api. Configurado en infrastructure/storage.tf (ADR-039).
     */
    PUBLIC_ASSETS_BUCKET: z.string().min(1).default('booster-ai-public-assets-prod'),
  })
  // Invariantes cross-field GCP (audit 2026-06-14 P0-D): tras eliminar los IDs
  // de prod hardcodeados, exigimos las env vars exactamente cuando un feature
  // las necesita, fallando rápido en el startup en vez de apuntar a prod.
  .superRefine((env, ctx) => {
    const errors = [
      ...checkGcpConfigInvariants({
        nodeEnv: env.NODE_ENV,
        observabilityDashboardActivated: env.OBSERVABILITY_DASHBOARD_ACTIVATED,
        googleCloudProject: env.GOOGLE_CLOUD_PROJECT,
        billingExportTable: env.BILLING_EXPORT_TABLE,
      }),
      // Backend local de certificados (E2E, T10-02) vetado en producción.
      ...checkCertificateBackendInvariants({
        nodeEnv: env.NODE_ENV,
        signingKeyId: env.CERTIFICATE_SIGNING_KEY_ID,
        certificatesBucket: env.CERTIFICATES_BUCKET,
      }),
      // Backend de disco de la foto de entrega (pruebas) vetado en producción.
      ...checkEvidenciaBucketInvariants({
        nodeEnv: env.NODE_ENV,
        bucket: env.DELIVERY_EVIDENCE_BUCKET,
      }),
      ...checkDocumentosFlotaBucketInvariants({
        nodeEnv: env.NODE_ENV,
        bucket: env.FLEET_DOCUMENTS_BUCKET,
      }),
      // Buzón de correos en disco (E2E) vetado en producción.
      ...checkEmailOutboxInvariants({ nodeEnv: env.NODE_ENV, outboxDir: env.EMAIL_OUTBOX_DIR }),
    ];
    for (const message of errors) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
    if ((env.MATCHING_VIA_MICROSERVICE || env.MATCHING_SHADOW) && !env.MATCHING_ENGINE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MATCHING_ENGINE_URL'],
        message: 'MATCHING_VIA_MICROSERVICE o MATCHING_SHADOW activos exigen MATCHING_ENGINE_URL',
      });
    }
    if (
      (env.NOTIFICATIONS_VIA_MICROSERVICE || env.NOTIFICATIONS_SHADOW) &&
      !env.NOTIFICATION_EVENTS_TOPIC
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFICATION_EVENTS_TOPIC'],
        message:
          'NOTIFICATIONS_VIA_MICROSERVICE o NOTIFICATIONS_SHADOW activos exigen NOTIFICATION_EVENTS_TOPIC',
      });
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const config: ApiEnv = parseEnv(apiEnvSchema);
