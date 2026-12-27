# Cloud Run services + GKE Autopilot (para TCP gateway Teltonika).
# Los Cloud Run arrancan con imagen placeholder — CI/CD los actualiza después.

# =============================================================================
# CLOUD RUN SERVICES (via módulo reusable)
# =============================================================================

locals {
  common_env_vars = {
    # "production" en todos los entornos. Staging es gemelo de prod (ADR-083):
    # varios servicios activan controles solo con NODE_ENV=production (firma
    # de Twilio, CA de Redis, backend de certificados), y cuatro ni siquiera
    # arrancan con otro valor que development/production/test. El entorno se
    # distingue por GOOGLE_CLOUD_PROJECT, no por esta variable.
    NODE_ENV             = "production"
    LOG_LEVEL            = "info"
    GOOGLE_CLOUD_PROJECT = var.project_id
    SERVICE_VERSION      = "0.0.0"
    # Memorystore Redis — compartido entre services para conversation store +
    # caching de OIDC tokens + rate limiting. Privado por VPC con AUTH +
    # transit encryption (SERVER_AUTHENTICATION) requeridos.
    REDIS_HOST = google_redis_instance.main.host
    REDIS_PORT = tostring(google_redis_instance.main.port)
    # REDIS_PASSWORD se movió a `common_secrets` (Secret Manager) para no exponer
    # el auth_string en plaintext en la config de la revisión Cloud Run
    # (redis-password-to-secret-manager). El valor se auto-deriva del recurso vía la
    # version `redis_auth` (data.tf, secret_data = google_redis_instance.main.auth_string).
    # `redis-auth` está EXCLUIDO del for_each de placeholders en security.tf: si no,
    # coexistiría un ROTATE_ME y el mount version="latest" podría montarlo → Redis AUTH
    # rota (patrón INC-2026-06-19). Con la exclusión, la única version es la real.
    REDIS_TLS = "true"
    # Server CA de Memorystore (SERVER_AUTHENTICATION): cert firmado por CA privada
    # por-instancia que NO está en el bundle público del sistema. Sin pinnearla,
    # ioredis falla con UNABLE_TO_VERIFY_LEAF_SIGNATURE (incidente 2026-06-07 tras
    # el replace de la instancia en ADR-058). Ver packages/config/src/redis-tls.ts.
    # Se inyectan TODOS los server_ca_certs (no solo [0]) para sobrevivir una
    # rotación de CA, durante la cual Memorystore expone el saliente + el entrante
    # a la vez; Node parsea todos los PEM del string.
    REDIS_CA_CERT = join("\n", google_redis_instance.main.server_ca_certs[*].cert)
  }

  common_secrets = {
    DATABASE_URL = google_secret_manager_secret.secrets["database-url"].secret_id
    # Auth string de Memorystore como secret-mount (antes plaintext env). Valor
    # auto-derivado vía la version `redis_auth` (secret_data = auth_string).
    REDIS_PASSWORD = google_secret_manager_secret.secrets["redis-auth"].secret_id
  }

  # Content SIDs de templates WhatsApp (validados `^HX` en config.ts). Mapa
  # env-var → nombre de secret. El MONTAJE de cada uno está gateado por
  # `var.content_sid_ready` (INC-2026-06-19 A7): un content-sid sin valor real
  # cargado NO se monta, para que su placeholder `ROTATE_ME_*` no falle el `^HX`
  # y tumbe el startup. Agregar uno nuevo acá entra no-montado por default.
  content_sid_secret_names = {
    CONTENT_SID_OFFER_NEW    = "content-sid-offer-new"
    CONTENT_SID_CHAT_UNREAD  = "content-sid-chat-unread"
    CONTENT_SID_TRACKING     = "content-sid-tracking"
    CONTENT_SID_SAFETY_ALERT = "content-sid-safety-alert"
    # activacion_conductor_v1 — el WhatsApp con el que el conductor activa su
    # cuenta (PIN + botón al enlace). Entra NO montado: `content_sid_ready` no
    # lo lista hasta que Meta apruebe y se cargue el `HX...` real.
    CONTENT_SID_ACTIVACION_CONDUCTOR = "content-sid-activacion-conductor"
  }

  # Solo los content-sids READY (valor real cargado) se montan en service_api.
  # `lookup(..., false)` → key ausente = NO montado (default seguro).
  ready_content_sid_secrets = {
    for env_name, secret_name in local.content_sid_secret_names :
    env_name => google_secret_manager_secret.secrets[secret_name].secret_id
    if lookup(var.content_sid_ready, secret_name, false)
  }

  # Lista de IDs de todas las secret versions que deben existir antes de crear
  # cualquier Cloud Run service que monte secrets. Se pasa a cada módulo via
  # `secret_versions_ready` para que Terraform propague el orden automáticamente.
  # Incluye los 14 placeholders originales + database_url (generado dinámicamente)
  # + las versions del set hotfix-2026-05-14 (1 placeholder + pepper aleatorio)
  # que ya están mounteadas por al menos un service.
  all_secret_versions_ready = concat(
    [for v in values(google_secret_manager_secret_version.placeholder) : v.id],
    [google_secret_manager_secret_version.database_url.id],
    [google_secret_manager_secret_version.redis_auth.id],
    [for v in values(google_secret_manager_secret_version.hotfix_2026_05_14_placeholder) : v.id],
    [google_secret_manager_secret_version.pin_rate_limit_hmac_pepper.id],
    [google_secret_manager_secret_version.picovoice_access_key_placeholder.id],
    [google_secret_manager_secret_version.cmf_api_key_placeholder.id],
    [google_secret_manager_secret_version.resend_api_key_placeholder.id],
  )

  # URLs *.run.app de los Cloud Run services — audience canónica para tráfico
  # interno Cloud Run-to-Cloud Run (el caller arma un OIDC token con audience
  # = la URL del service que va a invocar, y Google la valida contra esta
  # config). Cloud Run nombra cada service como
  # https://<service-name>-<project-number>.<region>.run.app.
  cloud_run_api_url = "https://booster-ai-api-${google_project.booster_ai.number}.${var.region}.run.app"
  cloud_run_bot_url = "https://booster-ai-whatsapp-bot-${google_project.booster_ai.number}.${var.region}.run.app"
  # T10-21: matching-engine recibe POST /ranking del api con ID token (aud =
  # esta URL) + Cloud Run IAM.
  cloud_run_matching_url = "https://booster-ai-matching-engine-${google_project.booster_ai.number}.${var.region}.run.app"
  # ADR-085: `aud` del OIDC del push de document.uploaded. Se declara además como
  # custom audience del servicio, así Cloud Run IAM la acepta sin depender de
  # qué URLs run.app acepta por defecto, y el worker la exige (PUSH_OIDC_AUDIENCE).
  cloud_run_document_url = "https://booster-ai-document-service-${google_project.booster_ai.number}.${var.region}.run.app"
  # URL del webhook de SMS de respaldo. Twilio firma con la URL que tiene en su
  # consola, así que ambas deben ser idénticas. Sale del número de proyecto para
  # que un apply sin tfvars no la deje vacía y el gateway responda 503 a todo.
  # `sms_fallback_webhook_url` queda como override.
  sms_fallback_webhook_url = (
    var.sms_fallback_webhook_url != ""
    ? var.sms_fallback_webhook_url
    : "https://booster-ai-sms-fallback-gateway-${google_project.booster_ai.number}.${var.region}.run.app/webhook"
  )
  # ADR-085: timeout del request de document-service y ack deadline de su
  # suscripción, del mismo valor. En push el ack no se extiende por mensaje:
  # si fuera menor que el timeout, Pub/Sub reentregaría mientras el request
  # original sigue vivo, el duplicado vería `procesando`, se saltearía y se
  # confirmaría, y un fallo posterior del original ya no tendría reintento.
  document_service_request_timeout_s = 300

  # URL pública canónica del api (post-migración DNS GoDaddy → Cloud DNS).
  # Usada como audience primaria del OIDC token desde el bot, y como webhook
  # URL configurada en Twilio Sender. El LB global rutea api.boosterchile.com
  # al backend del api (y /webhooks/whatsapp* al backend del bot — ver
  # url_map en networking.tf).
  public_api_url = "https://api.${var.domain}"
}

# --- apps/api ---
module "service_api" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-api"
  service_account_email = google_service_account.cloud_run_runtime.email

  # Pre-comercial (<=10 camiones): min=0 acepta cold starts de 5-10s tras
  # inactividad a cambio de ~CLP 50k/mes. Volver a 1 al firmar B2B con SLA.
  # Ver .specs/cost-optimization-precomercial.
  min_instances = 0
  max_instances = 20
  cpu           = "1"
  memory        = "1Gi"

  # El api enciende los flags MATCHING_* y NOTIFICATIONS_* (env de abajo), y el
  # mínimo de matching-engine y notification-service sale de esos mismos flags
  # (locals junto a service_matching_engine). Con este depends_on, Terraform
  # actualiza el api después de los dos servicios: si la revisión nueva de uno
  # no queda lista, el apply corta antes de prender el flag. Además, un
  # `-target=module.service_api` arrastra a los dos módulos, así que prender
  # un flag solo en el api también sube el mínimo del servicio.
  depends_on = [module.service_matching_engine, module.service_notification]

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME        = "booster-ai-api"
    FIREBASE_PROJECT_ID = var.project_id
    # T10-24 / ADR-012 Capa 2 — observatorio urbano (observatorio.tf).
    BIGQUERY_OBSERVATORY_DATASET = google_bigquery_dataset.observatory.dataset_id
    # .specs/observatorio-por-presentacion §3: el export manda `presentacion`
    # solo si la tabla ya tiene la columna (un load job falla con un campo
    # desconocido). Al leer el esquema, Terraform aplica la tabla antes que
    # el servicio y la bandera se enciende en el mismo apply.
    OBSERVATORIO_PRESENTACION_ACTIVADA = tostring(contains(
      [for columna in jsondecode(google_bigquery_table.observatorio_viajes.schema) : columna.name],
      "presentacion",
    ))
    # Repositorio documental F4: 4a (este service) sube el PDF/foto y el worker
    # document-service consume `document.uploaded`. Ambos deben apuntar al MISMO
    # bucket físico (`documents`) — service_document ya recibe DOCUMENTS_BUCKET.
    TRANSPORT_DOCUMENTS_BUCKET = google_storage_bucket.documents.name
    # Instrucciones de retiro: sin retención y borrado a los 90 días (decisión
    # del PO, spec instrucciones-retiro). La SA de runtime ya escribe por
    # roles/storage.objectUser del proyecto (iam.tf).
    INSTRUCCIONES_RETIRO_BUCKET = google_storage_bucket.uploads_raw.name
    # T10-21 — ranking de matching en matching-engine. Flags en `false` por
    # default: este apply no llama al servicio. MATCHING_ENGINE_URL es el
    # *.run.app. La zona privada lo resuelve a 199.36.153.8/30, un rango
    # público que PRIVATE_RANGES_ONLY no manda por el connector. Antes de
    # prender los flags: egress ALL_TRAFFIC en el api, o una ruta por el
    # connector, y probar la llamada.
    MATCHING_ENGINE_URL       = local.cloud_run_matching_url
    MATCHING_SHADOW           = tostring(var.matching_shadow)
    MATCHING_VIA_MICROSERVICE = tostring(var.matching_via_microservice)
    # ADR-090 — elegibilidad por carga (spec matching-desde-la-carga parte 2).
    # `sombra`: el matching vigente decide y la regla nueva se compara al lado.
    MATCHING_ELEGIBILIDAD_MODO = var.matching_elegibilidad_modo

    # ADR-088 — API `/rutas` (spec ruta-parada-servicio). Ver
    # var.rutas_api_activada. Matching `activa` es un flip aparte.
    RUTAS_API_ACTIVADA = tostring(var.rutas_api_activada)

    # T10-21 — enrutamiento del canal WhatsApp (notification-service). Flags
    # en `false` por default: el apply no cambia el comportamiento.
    NOTIFICATION_EVENTS_TOPIC      = google_pubsub_topic.notification_events.name
    NOTIFICATIONS_SHADOW           = tostring(var.notifications_shadow)
    NOTIFICATIONS_VIA_MICROSERVICE = tostring(var.notifications_via_microservice)

    # T10-21: sin este topic el api omite el publish (`config.ts` lo trata como
    # opcional) y todo documento queda en `pendiente` sin que el worker lo vea.
    DOCUMENT_UPLOADED_TOPIC = google_pubsub_topic.document_uploaded.name
    # API_AUDIENCE valida los OIDC tokens entrantes. CSV de URLs aceptadas
    # como diseño permanente:
    #   - public_api_url (api.boosterchile.com): el bot → api va por acá
    #     desde ADR-062 (el api pasó a ingress INTERNAL_LOAD_BALANCER, así
    #     que el bot ya no puede usar el *.run.app como service-to-service).
    #   - cloud_run_api_url (*.run.app): aceptada para los 9 Cloud Scheduler
    #     jobs, que entran por el run.app del api como tráfico interno del
    #     proyecto (no se re-rutearon — siguen funcionando con ingress interno).
    # Ambas se mantienen aceptadas; su costo es 0.
    API_AUDIENCE      = "${local.public_api_url},${local.cloud_run_api_url}"
    ALLOWED_CALLER_SA = google_service_account.cloud_run_runtime.email
    # Safety fan-out (P0-G): el endpoint /internal/safety-events valida que el
    # OIDC entrante (push subscription safety-p0) venga de este SA.
    SAFETY_PUSH_CALLER_SA = google_service_account.safety_push_invoker.email
    # Origins permitidos al api. La PWA nueva corre en https://app.${var.domain}
    # — sin esto el browser bloquea preflight OPTIONS y todas las requests
    # cross-origin desde el frontend fallan con "Failed to fetch".
    CORS_ALLOWED_ORIGINS = "${local.public_api_url},https://${var.domain},https://www.${var.domain},https://app.${var.domain},${local.cloud_run_api_url}"

    # B.8 — dispatcher de notificaciones WhatsApp post-matching.
    # El api comparte el mismo Sender (+19383365293) que el bot — Twilio
    # identifica el sender por From + auth, así que ambos servicios pueden
    # mandar mensajes desde el mismo número. TWILIO_AUTH_TOKEN va por
    # Secret Manager (mismo secret `twilio-auth-token` que el bot).
    TWILIO_FROM_NUMBER = var.twilio_from_number
    # CONTENT_SID_OFFER_NEW + CONTENT_SID_CHAT_UNREAD se mueven a Secret
    # Manager (ver `secrets` block más abajo). Razón del refactor:
    # mantenerlos como variable Terraform causaba drift cuando alguien
    # los cargaba con `-var=...` y el siguiente apply sin override los
    # blanqueaba (incidente 2026-05-07). Ahora viven en Secret Manager,
    # se cargan con `gcloud secrets versions add` y persisten entre
    # applies sin requerir tfvars locales.
    # WEB_APP_URL usa el dominio público del frontend para construir el
    # deep-link al dashboard en el template de WhatsApp.
    WEB_APP_URL = "https://app.${var.domain}"

    # Remitente canónico de todos los correos Resend (PO 2026-11-16).
    # Antes caía al default de config.ts (`no-reply@`); contacto@ es el From
    # único. El dominio debe estar verificado en Resend (email.tf / DNS).
    EMAIL_FROM = "Booster <contacto@${var.domain}>"

    # KMS key para firmar certificados de huella de carbono (RSA-PSS 4096
    # SHA256). El servicio emitirCertificadoViaje hace asymmetricSign con
    # esta key cuando un viaje pasa a entregado. Bucket de almacenamiento
    # del PDF firmado: gs://${certificates_bucket}/certificates/. Bucket
    # PROPIO sin retention SII desde 2026-06-11 (sec-h3 §14.1.b): la
    # re-emisión sobrescribe paths y chocaba con la retención de documents.
    CERTIFICATE_SIGNING_KEY_ID = google_kms_crypto_key.certificate_carbono_signing.id
    CERTIFICATES_BUCKET        = google_storage_bucket.certificates.name

    # P3.b — chat SSE realtime. El api publica al topic post-INSERT de
    # mensaje, y los GET /:id/messages/stream crean subscriptions
    # efímeras filtradas por assignment_id.
    CHAT_PUBSUB_TOPIC = google_pubsub_topic.chat_messages.name

    # P3.f — bucket privado para fotos del chat. Sin esto, el endpoint
    # POST /assignments/:id/messages/photo-upload-url responde 503
    # attachments_disabled. Lifecycle 90 días en el bucket borra fotos
    # automáticamente.
    CHAT_ATTACHMENTS_BUCKET = google_storage_bucket.chat_attachments.name

    # .specs/foto-entrega — bucket privado de la foto de la entrega. Sin
    # esto, POST /assignments/:id/evidencia-entrega/foto responde 503
    # storage_unavailable y la entrega se confirma igual.
    DELIVERY_EVIDENCE_BUCKET = google_storage_bucket.delivery_evidence.name

    # .specs/archivo-documentos-flota — bucket privado de los archivos de los
    # documentos de camiones y conductores. Sin esto, subir un archivo
    # responde 503 storage_unavailable y el documento se guarda sin archivo.
    FLEET_DOCUMENTS_BUCKET = google_storage_bucket.fleet_documents.name

    # P3.d — Cloud Scheduler invoca /admin/jobs/* con OIDC firmado por
    # este SA. El middleware createAuthMiddleware valida claims.email
    # contra esto. Sin esta env var los endpoints /admin/jobs/* responden
    # 401 (configurable en server.ts).
    INTERNAL_CRON_CALLER_SA = google_service_account.internal_cron_invoker.email

    # ADR-033 — Matching engine v2 feature flag + pesos custom. Default
    # `false` mantiene el v1 capacity-only intacto. Flip a `true` cuando
    # los backtests muestren delta favorable. Reversible sin redeploy de
    # código. Ver variables.tf para rollout plan.
    MATCHING_ALGORITHM_V2_ACTIVATED = tostring(var.matching_algorithm_v2_activated)
    MATCHING_V2_WEIGHTS_JSON        = var.matching_v2_weights_json

    # ADR-035 (Wave 4) — Auth universal RUT + clave numérica. Default
    # `false` mantiene el flow legacy email/password. Cuando `true`,
    # `/login` muestra selector de tipo usuario + form RUT+clave para
    # todos los roles (no solo conductor).
    #
    # Rollout staged:
    #   1. PR 1 (foundation backend): flag=false default. Endpoint vivo
    #      sin uso desde UI.
    #   2. PR 2 (este PR — UI selector): flag=false default. Activar en
    #      staging para validar smoke E2E. Si OK, activar en prod.
    #   3. PR 3 (migración 30d): forzar rotación al login siguiente de
    #      usuarios con email/password legacy.
    AUTH_UNIVERSAL_V1_ACTIVATED = tostring(var.auth_universal_v1_activated)

    # Impersonación auditada (#584/#585/#586) — cuando ON, POST
    # /auth/impersonate + GET /auth/impersonate/targets quedan operativos
    # (guard de escritura fail-closed, auditoría en eventos_impersonacion,
    # banner + picker ya en main). Con OFF responden 503. Triple guard:
    # esta env var + requirePlatformAdmin (allowlist) + escritura solo sobre
    # empresas es_usuario_prueba. Flip reversible (var.impersonation_v1_activated).
    IMPERSONATION_V1_ACTIVATED = tostring(var.impersonation_v1_activated)

    # `.specs/mfa-admin-plataforma` — segundo factor obligatorio para el panel
    # (requirePlatformAdmin → 403 mfa_requerido; login-rut de admins → 403).
    # Default false; se enciende tras enrolar a todos los admins.
    MFA_ADMIN_PLATAFORMA_OBLIGATORIO = tostring(var.mfa_admin_plataforma_obligatorio)

    # ADR-036 (Wave 5) — Wake-word "Oye Booster" para conductor. Default
    # `false`. Activar SOLO después de entrenar el modelo custom con
    # voces chilenas (Wave 5 PR 2). El conductor además debe opt-in en
    # su configuración (default OFF en localStorage).
    WAKE_WORD_VOICE_ACTIVATED = tostring(var.wake_word_voice_activated)

    # T10-22 — modelos de Porcupine que la PWA baja en runtime vía
    # GET /me/wake-word (wake-word.tf). Vacíos → la ruta responde
    # `disponible: false, motivo: sin_modelo`.
    WAKE_WORD_KEYWORD_URL = var.wake_word_keyword_url
    WAKE_WORD_MODEL_URL   = var.wake_word_model_url

    # T10-23 — eco-routing en tiempo real (default false).
    ECO_ROUTING_REALTIME_ACTIVATED = tostring(var.eco_routing_realtime_activated)

    # ADR-080 — mandato de cobro. Default false (modo conector). Encender solo
    # con las seis precondiciones de §6 evidenciadas en
    # .specs/mandato-de-cobro/activacion.md. El tope del float es 0 por
    # omisión: sin decisión escrita del PO, Booster no adelanta caja propia.
    MANDATO_COBRO_ACTIVATED        = tostring(var.mandato_cobro_activated)
    MANDATO_COBRO_FLOAT_MAXIMO_CLP = tostring(var.mandato_cobro_float_maximo_clp)

    # ADR-039 — Site Settings Runtime Configuration. Bucket de assets
    # editables (logos, favicons) subidos desde el admin. Reuso del
    # bucket public_assets existente (no es realmente público por org
    # policy; servimos via signed URLs TTL 7 días desde el api).
    PUBLIC_ASSETS_BUCKET = google_storage_bucket.public_assets.name

    # Allowlist de operadores Booster que pueden entrar a /admin/* del API
    # y /app/platform-admin/* de la PWA. CSV de emails (lower-cased en
    # comparison). Sin esta env var nadie es admin — el código defaultea
    # a array vacío. Era un bug detectado post-stack ADR-033.
    BOOSTER_PLATFORM_ADMIN_EMAILS = var.booster_platform_admin_emails

    # Observability dashboard — spec 2026-05-13. Lee billing_export
    # (BigQuery), Cloud Monitoring API, Twilio Usage, Google Workspace
    # Admin SDK. Feature flag para rollback rápido vía terraform var.
    OBSERVABILITY_DASHBOARD_ACTIVATED  = tostring(var.observability_dashboard_activated)
    BILLING_EXPORT_TABLE               = var.billing_export_table
    GOOGLE_WORKSPACE_DOMAIN            = var.google_workspace_domain
    GOOGLE_WORKSPACE_IMPERSONATE_EMAIL = var.google_workspace_impersonate_email
    # SA dedicada al reader (cero-key, signJwt via IAM Credentials).
    # Definida en iam.tf como google_service_account.observability_workspace_reader.
    GOOGLE_WORKSPACE_READER_SA_EMAIL = google_service_account.observability_workspace_reader.email
    # Precios USD/seat/mes — Workspace API no los expone, configurados
    # como vars Terraform. PO actualiza si Google cambia pricing.
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STARTER    = tostring(var.google_workspace_price_per_seat_usd_starter)
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_STANDARD   = tostring(var.google_workspace_price_per_seat_usd_standard)
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_PLUS       = tostring(var.google_workspace_price_per_seat_usd_plus)
    GOOGLE_WORKSPACE_PRICE_PER_SEAT_USD_ENTERPRISE = tostring(var.google_workspace_price_per_seat_usd_enterprise)
    MONTHLY_BUDGET_USD                             = tostring(var.monthly_budget_usd)

    # T3 SEC-001 (sec-001-cierre §3 round 4 P1-R4-4 + P0-4) — gating del
    # fail-closed startup cuando runMigrations falla. Default false en
    # Sprint 1 prod (legacy behavior preservada); flip a true en Sprint 2.
    # El env var se lee en apps/api/src/main.ts vía runMigrationsGated.
    # PLAIN env var (no secret) — fix moved aquí desde `secrets` block 2026-05-25:
    # Sprint 1 T3 leftover bug lo dejó en bloque secrets causando que Cloud
    # Run intentara mount un secreto llamado literalmente "false" (= valor
    # de tostring(false)). Apply falló con "Secret projects/.../secrets/false
    # was not found" en el primer Sprint 2a apply 2026-05-25T17:55Z.
    STRICT_MIGRATION_ORDERING = tostring(var.strict_migration_ordering)

    # SEC-001 H1.2 Sprint 2c-B T8 pre-apply (2026-05-29) — activa el flow
    # de admin-approval signup-request rate-limited. Default false en
    # config (apps/api/src/config.ts:booleanFlag(false)); flip a true
    # aquí post ADR-052 Accepted (Sprint 2b T13 canary success) para
    # que el Cloud Function `beforeCreate` blocking-function tenga un
    # destino UX válido cuando rechace signups Google ad-hoc. Sin esto,
    # los rechazados ven "Coming soon" del admin UI sin path forward.
    SIGNUP_REQUEST_FLOW_ACTIVATED = tostring(var.signup_request_flow_activated)

    # W1.5 (runbook activación onboarding, onboarding-flow-redesign Fase 1
    # T1.4) — KILL SWITCH del path de onboarding admin-provisioned (token
    # one-shot). Default false: este PR solo deja código+infra mergeables;
    # el flip a true es un apply DEDICADO del PO tras rotar el secret de
    # firma + agendar el reaper T1.7 + ratificar TTL/sign-off (ver
    # docs/corfo/hito-2/runbook-activacion-onboarding.md).
    ADMIN_PROVISIONED_ONBOARDING_ENABLED = tostring(var.admin_provisioned_onboarding_enabled)
  })
  secrets = merge(local.common_secrets, {
    # Mismo secret que el bot — un solo lugar de verdad para rotaciones.
    # El SA del Cloud Run del api tiene secretAccessor sobre todo el set
    # vía security.tf, así que no hace falta IAM extra.
    TWILIO_ACCOUNT_SID = google_secret_manager_secret.secrets["twilio-account-sid"].secret_id
    TWILIO_AUTH_TOKEN  = google_secret_manager_secret.secrets["twilio-auth-token"].secret_id

    # T10-22 — AccessKey de Picovoice (wake-word.tf). El placeholder
    # ROTATE_ME_ cuenta como ausente en GET /me/wake-word.
    PICOVOICE_ACCESS_KEY = google_secret_manager_secret.picovoice_access_key.secret_id

    # ADR-079 §4 — clave de la API UF de la CMF (valor-uf.tf). Sin validación
    # de formato: el placeholder ROTATE_ME_ cuenta como ausente (solo SII).
    CMF_API_KEY = google_secret_manager_secret.cmf_api_key.secret_id

    # B.8 — Content SIDs de templates WhatsApp (offer-new, chat-unread, tracking,
    # safety-alert). Validados `^HX[a-fA-F0-9]+$` en config.ts (preprocess
    # ''→undefined + .optional()). Se MONTAN vía `local.ready_content_sid_secrets`
    # (agregado al merge abajo), gateado por `var.content_sid_ready` — un content-sid
    # sin valor real cargado NO se monta (INC-2026-06-19 A7).
    #
    # ⚠️ A6 (corrección INC-2026-06-19): el placeholder `ROTATE_ME_*` que crea
    # security.tf es NO-VACÍO → NO matchea `^HX` → si se MONTA, `parseEnv` hace
    # "Refusing to start" (NO "el dispatcher loguea warn y skipea" — eso solo pasa
    # con valor ausente/undefined). Por eso A7 no lo monta hasta que esté ready; con
    # el valor real (`HX...`) cargado, el dispatcher sí degrada a warn si Twilio lo
    # rechaza. Cargar valores: docs/runbooks/load-content-sids.md +
    # docs/runbooks/terraform-apply.md (§secrets validados por formato).

    # P3.c — Web Push VAPID. El api firma cada push con la privada (JWT
    # Authorization header al push service del browser). La pública se
    # incluye en cada push como Crypto-Key header y también la consume
    # el frontend al subscribe. Generadas post-deploy con
    # `npx web-push generate-vapid-keys`.
    WEBPUSH_VAPID_PUBLIC_KEY  = google_secret_manager_secret.secrets["webpush-vapid-public-key"].secret_id
    WEBPUSH_VAPID_PRIVATE_KEY = google_secret_manager_secret.secrets["webpush-vapid-private-key"].secret_id

    # W1.5 (runbook activación onboarding) — secreto de firma HMAC del token
    # one-shot de onboarding admin-provisioned. El mount usa version="latest";
    # con `admin_provisioned_onboarding_enabled=false` (default) el api ni
    # siquiera lee esta env var (ONBOARDING_TOKEN_SIGNING_SECRET es opcional
    # en config.ts, solo requerida cuando el flag está ON). Rotar el valor
    # real ANTES del flip: `gcloud secrets versions add
    # onboarding-token-signing-secret` — el placeholder ROTATE_ME_* cae en el
    # denylist de assertStrongSecret (apps/api/src/services/onboarding-token.ts),
    # así que un flip sin rotar deja el endpoint fail-closed (503) en vez de
    # firmar tokens forjables con un valor público.
    ONBOARDING_TOKEN_SIGNING_SECRET = google_secret_manager_secret.secrets["onboarding-token-signing-secret"].secret_id

    # NOTA observability dashboard: el reader SA usa IAM Credentials
    # `signJwt` para producir JWTs DWD on-the-fly (cero-key). No hay
    # secret JSON que montar. El email del reader SA viene de env vars
    # (no de Secret Manager) porque no es sensible.

    # ADR-038: GOOGLE_ROUTES_API_KEY eliminada. apps/api ahora autentica
    # contra Routes API con ADC + header X-Goog-User-Project (el SA del
    # runtime tiene roles/serviceusage.serviceUsageConsumer, suficiente).
    # El secret google-routes-api-key queda en Secret Manager como
    # artefacto histórico — la API key real se elimina con
    # `gcloud services api-keys delete e091850a-d5ea-4941-bcf0-8f966032b58b`
    # post-apply.
    #
    # ADR-037: GEMINI_API_KEY eliminada con el mismo patrón (Vertex AI +
    # ADC con roles/aiplatform.user). API key Booster Gemini ya eliminada
    # post-apply de PR #196.

    },
    # CONTENT_SID_* gateados por readiness (INC-2026-06-19 A7): solo se montan los
    # que tienen valor real cargado (`var.content_sid_ready[name] = true`). Default
    # = los 4 actuales true → plan No changes. Un content-sid no-ready queda fuera
    # del mount → su env var ausente → config.ts undefined (.optional()) → arranca.
    local.ready_content_sid_secrets,
    # T10-04: correo saliente. Gateado por readiness, como los content-sid
    # (email.tf); sin el flag la env queda ausente y el api usa el
    # LoggingEmailSender.
    var.resend_api_key_ready ? {
      RESEND_API_KEY = google_secret_manager_secret.resend_api_key.secret_id
    } : {},
  )

  vpc_connector = google_vpc_access_connector.serverless.id

  # Público para que el browser pueda hacer preflight OPTIONS desde la PWA
  # (los CORS preflight no llevan Authorization header — Cloud Run sin
  # allUsers los rechaza con 403 antes de que el middleware CORS responda).
  # La auth real la hace el middleware Firebase Auth a nivel app, no Cloud
  # Run. Mismo patrón que el bot para webhooks Twilio. El override de org
  # policy en org-policies.tf permite allUsers a nivel proyecto.
  public = true

  # ADR-062: solo alcanzable vía GCLB (+ Cloud Armor) y callers internos del
  # proyecto (Cloud Scheduler /admin/jobs, whatsapp-bot→api). Cierra el
  # bypass directo del *.run.app que hacía forjable el XFF (review ola 2).
  # `public=true` se mantiene: el GCLB reenvía tráfico anónimo (preflight
  # CORS, browsers) y el ingress es la barrera de RED, complementaria al IAM.
  ingress = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"

  secret_versions_ready = local.all_secret_versions_ready

  # T13 SEC-001 Sprint 2b (SC-1.2.3 + ADR-052) — Cloud Build canary deploy
  # gestiona traffic split entre revisiones (deploy-canary --no-traffic +
  # route-canary --to-tags + canary-verify + deploy-api --to-revisions). Sin
  # este flag, `terraform apply` revierte el split y mata el canary mid-30min.
  # Scope: solo `service_api`; los otros 8 services siguen con traffic
  # gestionado por Terraform (default false).
  traffic_managed_externally = true

  labels = { app = "api", env = var.environment }
}

# --- apps/web (PWA) ---
module "service_web" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-web"
  service_account_email = google_service_account.cloud_run_runtime.email

  # ADR-034: tráfico real ~100 req/día (~0.001 RPS). Cold start 5-10s tolerable
  # para landing pública. Si el tráfico crece 10× → volver a min=1.
  min_instances = 0
  max_instances = 10
  memory        = "512Mi"

  env_vars = {
    NODE_ENV = "production"
  }

  # PWA estática servida con nginx — debe ser pública para que cualquier
  # browser anónimo pueda cargar el bundle. La auth la maneja Firebase a
  # nivel cliente (las VITE_FIREBASE_* viajan en el bundle por diseño).
  # El override de org policy en org-policies.tf permite allUsers a nivel
  # proyecto, así que la binding está autorizada.
  public = true

  # ADR-062: servida 100% vía GCLB (app/marketing domain). Sin callers
  # directos al run.app → canary seguro del posture internal-and-cloud-LB.
  ingress = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "web", env = var.environment }
}

# NOTA: `module "service_marketing"` (Cloud Run booster-ai-marketing) fue
# eliminado en 2026-05-13. Era un placeholder (imagen `gcr.io/cloudrun/
# placeholder`) sin código fuente real ni IAM policy, conectado al LB via
# backend `backend-booster-ai-marketing` y NEG marketing — tampoco recibía
# tráfico porque DNS apex/www no apuntaban al LB. Auditoría de dominios
# confirmó código IaC muerto.
#
# Reemplazo: apex/www ahora apuntan al LB y el url_map hace redirect 301
# a app.boosterchile.com (ver path_matcher "marketing" en networking.tf).
# Cuando exista proyecto marketing real, recrear el módulo + backend.

# --- apps/matching-engine ---
module "service_matching_engine" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-matching-engine"
  service_account_email = google_service_account.cloud_run_runtime.email

  # T10-21: servicio HTTP request-driven (POST /ranking desde el api, dentro de
  # la transacción del matching). Con un flag encendido, min_instances=1 evita
  # el cold start en ese camino síncrono; cpu_idle=true (default) porque no hay
  # trabajo de fondo.
  #
  # Con matching_shadow y matching_via_microservice en false nadie lo llama: el
  # api rankea en proceso (modo `local` de matching-ranking.ts). Auditoría de
  # costos 2026-10-21: 0 requests en 30 días y ~USD 11/mes por la instancia
  # mínima. Por eso el mínimo se deriva de los flags: el mismo apply que prende
  # uno lo sube a 1, antes de tocar el api (depends_on de service_api). El
  # deploy de Cloud Build ya no pasa --min-instances
  # (cloudbuild.production.yaml), así que este valor es el que manda.
  #
  # Decisión del PO (2026-10-19): el ingress queda INTERNAL_ONLY, como en vivo.
  # No se aplica el INGRESS_TRAFFIC_ALL de #765. VPC, DATABASE_URL y Redis se
  # mantienen: es la conectividad que el servicio tiene hoy; sacarla en este
  # apply le quitaría la red a la revisión viva. El binario nuevo no las usa
  # (cómputo puro); quedan montadas a propósito.
  min_instances = local.matching_engine_min_instances
  max_instances = 10
  cpu           = "1"
  memory        = "512Mi"

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME = "booster-ai-matching-engine"
    # Defensa extra sobre el IAM de roles/run.invoker: el servicio exige aud
    # = su URL y email = SA runtime del api. El ingress no se abre por esto.
    OIDC_AUDIENCE     = local.cloud_run_matching_url
    ALLOWED_CALLER_SA = google_service_account.cloud_run_runtime.email
  })
  secrets = local.common_secrets

  vpc_connector = google_vpc_access_connector.serverless.id

  public = false

  # INTERNAL_ONLY (ADR-063, decisión del PO 2026-10-19). 199.36.153.8/30,
  # adonde la zona privada resuelve MATCHING_ENGINE_URL, es un rango público:
  # PRIVATE_RANGES_ONLY no lo manda por el connector. Los flags del api siguen
  # en false. Antes de prenderlos hace falta egress ALL_TRAFFIC, o una ruta
  # por el connector, y probar la llamada.
  ingress = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "matching-engine", env = var.environment }
}

locals {
  # Mínimo de instancias de los microservicios de T10-21 según sus flags: 1 si
  # el api los usa (sombra o corte), 0 si no. Ver los comentarios de
  # service_matching_engine y service_notification.
  matching_engine_min_instances      = (var.matching_shadow || var.matching_via_microservice) ? 1 : 0
  notification_service_min_instances = (var.notifications_shadow || var.notifications_via_microservice) ? 1 : 0
}

# --- apps/telemetry-processor (Pub/Sub PULL consumer / StreamingPull) ---
module "service_telemetry_processor" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-telemetry-processor"
  service_account_email = google_service_account.cloud_run_runtime.email

  # Pub/Sub PULL consumer (StreamingPull dentro del container:
  # apps/telemetry-processor/src/main.ts → `subscription.on('message')`). NO es push:
  # las subscriptions `telemetry-events-processor-sub` y `crash-traces-processor-sub`
  # no tienen pushConfig.
  #
  # ⚠️ min_instances=1 + cpu_idle=false son OBLIGATORIOS, no optimización: el loop de
  # pull NO es request-driven, así que con min=0 la instancia escala a cero (nadie
  # consume) y con cpu_idle=true queda CPU-throttled entre requests (el pull se starvea).
  # Causa del incidente 2026-06-07 (telemetría caída ~26h con la config previa min=0 +
  # "push consumer"). La recurrencia ahora la detecta `telemetry_consumer_stalled_p1`
  # (telemetry-monitoring.tf) en ~35min. Coincide con el fix de runtime (revisión 00312).
  #
  # cpu=1 (ADR-081): 2 vCPU always-on eran ~USD 95/mes para una flota de un
  # dígito de Teltonika. 1 vCPU + 1 Gi mantiene el pull vivo y corta ~la mitad
  # de ese CPU. No bajar de 1 ni volver a cpu_idle=true.
  min_instances = 1
  max_instances = 50
  cpu_idle      = false
  cpu           = "1"
  memory        = "1Gi"
  concurrency   = 10 # control de rate a Firestore/BigQuery

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME = "booster-ai-telemetry-processor"
    REDIS_HOST   = google_redis_instance.main.host
    REDIS_PORT   = tostring(google_redis_instance.main.port)
    # Wave 2 B3 — crash trace persistence
    GCS_CRASH_TRACES_BUCKET          = google_storage_bucket.crash_traces.name
    BIGQUERY_CRASH_DATASET           = google_bigquery_dataset.telemetry.dataset_id
    BIGQUERY_CRASH_TABLE             = google_bigquery_table.crash_events.table_id
    PUBSUB_SUBSCRIPTION_CRASH_TRACES = google_pubsub_subscription.crash_traces_processor.name
    # Safety fan-out (P0-G): topic al que el processor publica crash/unplug/jamming.
    SAFETY_EVENTS_TOPIC = google_pubsub_topic.telemetry_events_safety_p0.name
  })
  secrets = local.common_secrets

  vpc_connector = google_vpc_access_connector.serverless.id

  public = false

  # ADR-063 (completa ADR-062): consumidor pull de Pub/Sub (conexión
  # SALIENTE), sin NEG en el GCLB, sin callers HTTP entrantes. INTERNAL_ONLY
  # (más restrictivo que internal-and-cloud-LB: no necesita el LB) cierra el
  # run.app a nivel de red → un token de invoker robado deja de ser explotable
  # desde internet (contención de blast-radius; IAM era la única barrera).
  ingress = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "telemetry-processor", env = var.environment }
}

# --- apps/notification-service ---
module "service_notification" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-notification-service"
  service_account_email = google_service_account.cloud_run_runtime.email

  # T10-21: consumer Pub/Sub PULL de `notification-events` (StreamingPull en
  # main.ts). Con un flag encendido, min_instances=1 + cpu_idle=false son
  # obligatorios: con min=0 la instancia escala a cero y nadie consume; con
  # cpu_idle=true el pull queda CPU-throttled (incidente telemetry-processor
  # 2026-06-07). Emisor sin estado (sin DB ni Redis): 512 Mi alcanzan.
  #
  # Con notifications_shadow y notifications_via_microservice en false no hay
  # nada que consumir: el api envía directo por Twilio (modo `directo` de
  # whatsapp-enrutado.ts) y no publica en notification-events. Auditoría de
  # costos 2026-10-21: 0 mensajes en 30 días y ~USD 45–60/mes por una
  # instancia con CPU siempre asignada. Por eso el mínimo se deriva de los
  # flags: el mismo apply que prende uno lo sube a 1, y el depends_on de
  # service_api hace que el api cambie después, solo si este servicio quedó
  # listo (la suscripción retiene 1 día). Si igual se prendiera un flag por
  # fuera de Terraform, lo detecta la alerta wave2_consumer_stalled
  # ["notification_events"] (telemetry-monitoring.tf). cpu_idle=false se
  # queda: con min=0 y sin trabajo no hay instancia; cada deploy o apply
  # levanta una por ≤15 min (costo despreciable). El deploy de Cloud Build ya
  # no pasa --min-instances (cloudbuild.production.yaml).
  #
  # max_instances=20 es lo que tiene el servicio en vivo. #764 lo bajó a 5
  # en código, pero ese apply no corrió; este reconcile no lo escala hacia abajo.
  min_instances = local.notification_service_min_instances
  max_instances = 20
  cpu_idle      = false
  cpu           = "1"
  memory        = "512Mi"

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME                            = "booster-ai-notification-service"
    PUBSUB_SUBSCRIPTION_NOTIFICATION_EVENTS = google_pubsub_subscription.notification_events_service.name
    # Mismo sender que api y bot. En modo sombra el hash incluye el sender:
    # si este valor difiere del del api, la sombra diverge (deriva de config).
    TWILIO_FROM_NUMBER = var.twilio_from_number
  })

  # Credenciales Twilio (mismos secrets que api y bot). REDIS_PASSWORD se
  # mantiene montado: common_env_vars inyecta REDIS_HOST/PORT a todos los
  # servicios y retirarlo es un cambio aparte.
  secrets = {
    TWILIO_ACCOUNT_SID = google_secret_manager_secret.secrets["twilio-account-sid"].secret_id
    TWILIO_AUTH_TOKEN  = google_secret_manager_secret.secrets["twilio-auth-token"].secret_id
    REDIS_PASSWORD     = google_secret_manager_secret.secrets["redis-auth"].secret_id
  }

  public = false

  # ADR-063 (completa ADR-062): consumidor pull de Pub/Sub (conexión
  # SALIENTE), sin NEG en el GCLB, sin callers HTTP entrantes. INTERNAL_ONLY
  # (más restrictivo que internal-and-cloud-LB: no necesita el LB) cierra el
  # run.app a nivel de red → un token de invoker robado deja de ser explotable
  # desde internet (contención de blast-radius; IAM era la única barrera).
  ingress = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "notification-service", env = var.environment }
}

# --- apps/sms-fallback-gateway (Wave 2 Track B4) ---
# Webhook receiver de Twilio para SMS fallback cuando el FMC150 no
# tiene GPRS y manda evento Panic via SMS.
module "service_sms_fallback_gateway" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-sms-fallback-gateway"
  service_account_email = google_service_account.cloud_run_runtime.email

  # Cold-start OK — los webhooks de Twilio toleran ~5s de latency.
  # min_instances=0 reduce costo en periodos sin SMS (idealmente 99%
  # del tiempo).
  min_instances = 0
  max_instances = 10
  cpu           = "1"
  memory        = "512Mi"

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME           = "booster-ai-sms-fallback-gateway"
    PUBSUB_TOPIC_TELEMETRY = google_pubsub_topic.telemetry_events.name
    # WEBHOOK_PUBLIC_URL: la URL canónica que Twilio tiene configurada
    # en su Console. El validator HMAC la usa como string base. Nunca queda
    # vacía (ver local.sms_fallback_webhook_url).
    WEBHOOK_PUBLIC_URL = local.sms_fallback_webhook_url
  })

  secrets = merge(local.common_secrets, {
    # Mismo Twilio account que usa el bot — un solo set de credenciales.
    TWILIO_AUTH_TOKEN = google_secret_manager_secret.secrets["twilio-auth-token"].secret_id
  })

  # public=true porque Twilio postea desde su infra al webhook. La
  # firma HMAC es la barrera de seguridad (no IAM/OIDC).
  public = true

  # ADR-062: SE MANTIENE en ALL a propósito (NO endurecer). Twilio postea
  # directo a su URL *.run.app y este servicio NO tiene NEG en el GCLB —
  # restringir el ingress rompería la ingesta de SMS de respaldo. Decisión
  # explícita, no omisión. Endurecer requiere primero frontear con GCLB.
  ingress = "INGRESS_TRAFFIC_ALL"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "sms-fallback-gateway", env = var.environment, wave = "2" }
}

# --- apps/whatsapp-bot ---
module "service_whatsapp_bot" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-whatsapp-bot"
  service_account_email = google_service_account.cloud_run_runtime.email

  # ADR-034: tráfico real ~19 req/día. Twilio (no Meta — la migración cambió de
  # proveedor) reintenta el webhook con backoff exponencial 3× si responde >15s,
  # por lo que cold starts de 5-10s no pierden mensajes. Cuando volumen supere
  # ~1 msg/min sostenidos, volver a min=1.
  min_instances = 0
  max_instances = 20

  # Fase 6.4 — bot migró a Twilio API (el número +1 938-336-5293 está en Twilio).
  # TWILIO_ACCOUNT_SID y TWILIO_FROM_NUMBER son env vars; TWILIO_AUTH_TOKEN
  # va por Secret Manager.
  #
  # TWILIO_WEBHOOK_URL debe coincidir EXACTAMENTE con la URL configurada en
  # Twilio console (porque Twilio firma con la URL). Post-migración DNS, la
  # URL canónica es https://api.boosterchile.com/webhooks/whatsapp — el LB
  # global rutea ese path al bot (ver url_map.path_matcher "api" en
  # networking.tf).
  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME = "booster-ai-whatsapp-bot"
    # bot → api vía el LB público (api.boosterchile.com), NO el *.run.app.
    # Cambiado 2026-06-14 (ADR-062): el api pasa a ingress
    # INTERNAL_LOAD_BALANCER, por lo que su *.run.app deja de ser alcanzable
    # como service-to-service (el egress del bot es PRIVATE_RANGES_ONLY → el
    # run.app es IP pública → saldría a internet y el ingress interno lo
    # rechaza). El LB SÍ es un origen aceptado por internal-and-cloud-LB.
    # El motivo histórico de usar run.app (evitar el falso positivo de
    # scannerdetection del WAF) ya NO aplica: la regla ALLOW priority-390 de
    # Cloud Armor (networking.tf) bypassa el WAF para host==api.boosterchile.com.
    # El api valida ambos audiences (API_AUDIENCE, compute.tf:95). Trade-off:
    # un hop de LB (~ms) — aceptable por el endurecimiento de red del api.
    API_URL           = local.public_api_url
    API_OIDC_AUDIENCE = local.public_api_url
    # TWILIO_FROM_NUMBER: variable porque cambia entre sandbox y producción.
    # Sandbox compartido (+14155238886) hasta que +19383365293 esté
    # registrado como WhatsApp Sender via Meta business verification (runbook
    # docs/runbooks/twilio-sender-registration.md).
    TWILIO_FROM_NUMBER = var.twilio_from_number
    # TWILIO_WEBHOOK_URL debe matchear EXACTAMENTE la URL configurada en
    # Twilio Sender (Inbound URL) porque la firma X-Twilio-Signature se
    # computa sobre esta URL + sorted body params. Si no coincide → 403.
    # Post-migración: api.boosterchile.com (LB rutea /webhooks/whatsapp* al
    # backend del bot via url_map.path_matcher en networking.tf).
    TWILIO_WEBHOOK_URL = "${local.public_api_url}/webhooks/whatsapp"
  })

  secrets = {
    TWILIO_ACCOUNT_SID = google_secret_manager_secret.secrets["twilio-account-sid"].secret_id
    TWILIO_AUTH_TOKEN  = google_secret_manager_secret.secrets["twilio-auth-token"].secret_id
    # REDIS_PASSWORD → secret redis-auth (Memorystore con AUTH_ENABLED=True). El
    # bot conecta a Redis (ver vpc_connector abajo); sin este mount un apply
    # dropea el REDIS_PASSWORD vivo (valor plano) → auth failure en runtime.
    REDIS_PASSWORD = google_secret_manager_secret.secrets["redis-auth"].secret_id
    # ADR-037: GEMINI_API_KEY eliminada. El bot WhatsApp no usa Gemini en
    # código — era binding huérfano.
  }

  # Necesario para llegar a Redis (172.25.0.4) que vive en VPC privado.
  # Sin esto, las conexiones a Memorystore Redis fallan con ETIMEDOUT.
  vpc_connector = google_vpc_access_connector.serverless.id

  public = true # webhook público — Twilio postea sin IAM; el bot valida X-Twilio-Signature

  # ADR-063 (completa ADR-062): el webhook de Twilio entra por el GCLB
  # (api.boosterchile.com/webhooks/whatsapp → backend del bot, ALLOW
  # priority-400 en Cloud Armor). INTERNAL_LOAD_BALANCER cierra el run.app
  # directo del bot manteniendo ese path. NO INTERNAL_ONLY: rechazaría el LB.
  ingress = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "whatsapp-bot", env = var.environment }
}

# --- apps/document-service ---
module "service_document" {
  source = "./modules/cloud-run-service"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  service_name          = "booster-ai-document-service"
  service_account_email = google_service_account.cloud_run_runtime.email

  # ADR-085: el modo de consumo lo decide var.document_service_push, junto con
  # la suscripción `document_uploaded_processor` (messaging.tf).
  #   - false (pull, T10-21): StreamingPull en main.ts, igual que
  #     telemetry-processor. min_instances=1 + cpu_idle=false son obligatorios:
  #     con min=0 nadie consume (no hay requests que despierten la instancia) y
  #     con cpu_idle=true el pull queda CPU-throttled (incidente 2026-06-07).
  #   - true (push): Pub/Sub hace POST a /pubsub/document-uploaded. Cada mensaje
  #     es un request, así que min=0 y CPU solo durante el request bastan: el
  #     servicio escala a cero sin dejar mensajes sin procesar.
  # 1 GiB porque rasterizar el PDF ocupa RAM. Concurrencia 4: medido con el
  # ingestor real, 4 fotos de 12 MP en paralelo llegan a ~670 MB de RSS
  # (`.specs/document-service-push/verify.md`); más requests por instancia no
  # aceleran el decode (WASM en un hilo) y acercan el OOM.
  min_instances                    = var.document_service_push ? 0 : 1
  max_instances                    = 10
  cpu_idle                         = var.document_service_push
  cpu                              = "1"
  memory                           = "1Gi"
  max_instance_request_concurrency = 4
  # = ack_deadline_seconds de document_uploaded_processor (messaging.tf).
  timeout_seconds = local.document_service_request_timeout_s

  env_vars = merge(local.common_env_vars, {
    SERVICE_NAME     = "booster-ai-document-service"
    DOCUMENTS_BUCKET = google_storage_bucket.documents.name
    UPLOADS_BUCKET   = google_storage_bucket.uploads_raw.name
    SIGNING_KEY_NAME = google_kms_crypto_key.document_signing.id
    # ADR-085: pull abre StreamingPull; push no. El endpoint push queda activo
    # en los dos modos (solo acepta el OIDC de PUSH_CALLER_SA con aud =
    # PUSH_OIDC_AUDIENCE), así el orden en que se actualizan la suscripción y la
    # revisión no deja mensajes en 404.
    DOCUMENT_CONSUMER_MODE = var.document_service_push ? "push" : "pull"
    PUSH_CALLER_SA         = google_service_account.document_push_invoker.email
    PUSH_OIDC_AUDIENCE     = local.cloud_run_document_url
  })
  # DTE_PROVIDER_* removidos (ADR-069): Booster ya no emite DTE. El skeleton de
  # document-service nunca leyó estos secretos; se elimina el binding para
  # reducir blast-radius. Las secret versions en Secret Manager (security.tf)
  # quedan para evaluación/destrucción en F4 (recepción de DTE de terceros).
  secrets = local.common_secrets

  # T10-21: Cloud SQL es IP privada; sin el connector el worker no reclama ni
  # persiste ninguna fila (mismo connector que api y telemetry-processor).
  vpc_connector = google_vpc_access_connector.serverless.id

  # public=false: Cloud Run IAM exige el OIDC del push (run.invoker solo para
  # document-push-invoker, messaging.tf) antes de que el request llegue al
  # container. La app repite la verificación de emisor y aud (src/push-auth.ts).
  public           = false
  custom_audiences = [local.cloud_run_document_url]

  # ADR-063 (completa ADR-062): sin NEG en el GCLB ni callers HTTP de
  # internet. INTERNAL_ONLY cierra el run.app a nivel de red → un token de
  # invoker robado deja de ser explotable desde internet. ADR-085: el push
  # entra igual, porque Cloud Run trata como interno el push de una
  # suscripción del mismo proyecto que apunta a la URL run.app por defecto
  # (no a un dominio propio). Por eso push_endpoint usa module.service_document.url.
  ingress = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  secret_versions_ready = local.all_secret_versions_ready

  labels = { app = "document-service", env = var.environment }
}

# =============================================================================
# GKE AUTOPILOT — para telemetry-tcp-gateway (conexiones TCP persistentes)
# ADR-005: Cloud Run no sirve TCP, necesitamos K8s.
# =============================================================================

resource "google_container_cluster" "telemetry" {
  name     = "booster-ai-telemetry"
  project  = google_project.booster_ai.project_id
  location = var.region

  enable_autopilot    = true
  deletion_protection = true

  network    = google_compute_network.vpc.id
  subnetwork = google_compute_subnetwork.private.id

  ip_allocation_policy {
    cluster_secondary_range_name  = "gke-pods"
    services_secondary_range_name = "gke-services"
  }

  master_authorized_networks_config {
    # Subnet privada para nodos GKE (acceso interno).
    cidr_blocks {
      cidr_block   = "10.10.0.0/20"
      display_name = "booster-ai-private-subnet"
    }

    # Cloud Build private worker pool (Trivy IaC #17, AVD-GCP-0049).
    # Workers viven en este peering range (/24) y pueden hacer kubectl
    # set image al deploy del gateway desde cloudbuild.production.yaml.
    cidr_blocks {
      cidr_block   = "${google_compute_global_address.cloudbuild_pool_range.address}/${google_compute_global_address.cloudbuild_pool_range.prefix_length}"
      display_name = "cloudbuild-private-pool"
    }

    # IAP TCP forwarding range — operadores acceden via:
    #   gcloud compute start-iap-tunnel ... && kubectl ...
    # IAP CIDR 35.235.240.0/20 es publicado por Google y estable.
    # Ref: https://cloud.google.com/iap/docs/using-tcp-forwarding
    cidr_blocks {
      cidr_block   = "35.235.240.0/20"
      display_name = "iap-tcp-forwarding"
    }

    # IPs de operadores adicionales (laptops corp, oficina, VPN egress).
    # Default empty — populate via terraform.tfvars:
    #   gke_operator_authorized_cidrs = ["192.0.2.42/32", "203.0.113.0/24"]
    dynamic "cidr_blocks" {
      for_each = var.gke_operator_authorized_cidrs
      content {
        cidr_block   = cidr_blocks.value.cidr
        display_name = cidr_blocks.value.name
      }
    }
  }

  # DNS-based control plane endpoint (ADR-058 / CD del gateway). Habilita acceso
  # al master via DNS + IAM (sin depender de red/VPC peering, que es no-transitivo
  # entre el pool de Cloud Build y el master). Permite que el pool same-region y
  # operadores con container.developer corran kubectl. master_authorized_networks
  # (arriba) sigue protegiendo el endpoint IP; el DNS endpoint se gobierna por IAM.
  control_plane_endpoints_config {
    dns_endpoint_config {
      allow_external_traffic = true
    }
  }

  private_cluster_config {
    enable_private_nodes    = true
    enable_private_endpoint = false
    master_ipv4_cidr_block  = "172.16.0.0/28"

    # Necesario para que Cloud Build private pool (peering distinto) y operadores
    # via IAP TCP puedan alcanzar el master interno (172.16.0.2) cross-region.
    # Sin esto, el VPC peering al master no propaga rutas a la peering del pool.
    # Ver PR #73 + post-apply manual gcloud update 2026-05-09.
    master_global_access_config {
      enabled = true
    }
  }

  release_channel {
    channel = "STABLE"
  }

  workload_identity_config {
    workload_pool = "${google_project.booster_ai.project_id}.svc.id.goog"
  }

  logging_config {
    enable_components = ["SYSTEM_COMPONENTS", "WORKLOADS"]
  }

  monitoring_config {
    enable_components = ["SYSTEM_COMPONENTS"]
    managed_prometheus {
      enabled = true
    }
  }

  resource_labels = {
    env        = var.environment
    managed_by = "terraform"
    purpose    = "telemetry-tcp-gateway"
  }

  depends_on = [google_project_service.apis]
}

# IP estática externa para el Network Load Balancer TCP de Teltonika
resource "google_compute_address" "telemetry_lb" {
  name    = "booster-telemetry-lb-ip"
  project = google_project.booster_ai.project_id
  region  = var.region

  description = "IP pública estática para el Network LB TCP del gateway Teltonika. Configurar esta IP en los dispositivos Teltonika."

  depends_on = [google_project_service.apis]
}
