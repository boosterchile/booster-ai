# Pub/Sub topics + dead-letter queues.
# Ver ADR-005 (telemetría), ADR-004 (trip events), ADR-006 (whatsapp inbound).

locals {
  # Cada topic se acompaña de su DLQ para mensajes que fallan al procesarse.
  pubsub_topics = [
    "telemetry-events",                  # Teltonika + PWA driver → processor
    "trip-events",                       # trip lifecycle state changes
    "whatsapp-inbound-events",           # mensajes Meta WhatsApp
    "notification-events",               # fan-out notificaciones
    "vehicle-availability-events",       # vehículos disponibles para matching
    "traffic-condition-events",          # congestión detectada → eco-routing
    "telemetry-events-safety-p0",        # Wave 2: Crash/Unplug/GNSS Jamming → notification
    "telemetry-events-security-p1",      # Wave 2: Tow/Auto Geofence → notification
    "telemetry-events-eco-score",        # Wave 2: Idling/Green/Speed → matching-algorithm
    "telemetry-events-trip-transitions", # Wave 2: Trip start-end/Geofence → trip-state-machine
    "document.uploaded",                 # F4-4a: api → worker TED (document-service, 4b)
  ]
}

# Topics principales
resource "google_pubsub_topic" "telemetry_events" {
  name    = "telemetry-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  message_retention_duration = "86400s" # 24h
  depends_on                 = [google_project_service.apis]
}

resource "google_pubsub_topic" "trip_events" {
  name    = "trip-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "whatsapp_inbound" {
  name    = "whatsapp-inbound-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "notification_events" {
  name    = "notification-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "vehicle_availability" {
  name    = "vehicle-availability-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  depends_on = [google_project_service.apis]
}

resource "google_pubsub_topic" "traffic_condition" {
  name    = "traffic-condition-events"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  depends_on = [google_project_service.apis]
}

# Topic `document-events` removido (ADR-069, O-8): era huérfano (0
# publishers, 0 subscriptions) tras la remoción de la emisión DTE/Sovos.

# Chat shipper↔transportista (P3.b). Cada vez que se inserta un mensaje
# en la tabla mensajes_chat, el api publica acá con atributo
# `assignment_id`. Los SSE consumers (HTTP long-poll en GET
# /assignments/:id/messages/stream) crean una subscription efímera con
# filtro `attributes.assignment_id = "..."` y cuando el cliente
# desconecta, la subscription se elimina.
#
# Retention corto (1h): si nadie está suscrito en ese momento (ningún tab
# abierto), el mensaje se pierde — el cliente igual se va a enterar al
# próximo GET listado (que va al DB, no al topic). El topic es solo el
# canal de "push instantáneo a tabs vivos".
resource "google_pubsub_topic" "chat_messages" {
  name    = "chat-messages"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
  }
  message_retention_duration = "3600s" # 1h
  depends_on                 = [google_project_service.apis]
}

# Repositorio documental de transporte (ADR-070, frente F4). El api publica acá
# tras persistir una fila `pendiente` en `documentos_transporte` (endpoint de
# subida, 4a). El worker TED (apps/document-service, sub-fase 4b) lo consume,
# decodifica el TED PDF417 y actualiza la fila. El consumer NO existe aún en 4a.
resource "google_pubsub_topic" "document_uploaded" {
  name    = "document.uploaded"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "document-service"
  }
  # 7 días: documentos tributarios no se pueden perder si el worker está caído.
  message_retention_duration = "604800s"
  depends_on                 = [google_project_service.apis]
}

# =============================================================================
# Wave 2 — Eventos AVL eventuales (Track B2)
# =============================================================================
# Los AVL IDs Panic/High Priority del FMC150 (Crash, Unplug, GNSS Jamming,
# Tow, Auto Geofence, Idling, Green Driving, Over Speeding, Trip,
# Geofence Zone) se rutean a 4 topics dedicados según su channel.
#
# El gateway (`apps/telemetry-tcp-gateway`) usa
# `routeEvent()` del package `@booster-ai/shared-schemas/avl-ids` para
# decidir el topic de cada evento detectado en un AVL packet. Mantener
# sincronizado: si agregás un channel nuevo en `event-router.ts`,
# agregalo acá también.

resource "google_pubsub_topic" "telemetry_events_safety_p0" {
  name    = "telemetry-events-safety-p0"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    wave       = "2"
    priority   = "panic"
  }
  # 7 días: eventos críticos no se pueden perder si el consumer está caído.
  message_retention_duration = "604800s"
  depends_on                 = [google_project_service.apis]
}

resource "google_pubsub_topic" "telemetry_events_security_p1" {
  name    = "telemetry-events-security-p1"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    wave       = "2"
    priority   = "high"
  }
  message_retention_duration = "604800s"
  depends_on                 = [google_project_service.apis]
}

resource "google_pubsub_topic" "telemetry_events_eco_score" {
  name    = "telemetry-events-eco-score"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    wave       = "2"
    purpose    = "eco-score-aggregation"
  }
  # Eco Score es agregación offline; 24h es suficiente.
  message_retention_duration = "86400s"
  depends_on                 = [google_project_service.apis]
}

resource "google_pubsub_topic" "telemetry_events_trip_transitions" {
  name    = "telemetry-events-trip-transitions"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    wave       = "2"
    consumer   = "trip-state-machine"
  }
  message_retention_duration = "86400s"
  depends_on                 = [google_project_service.apis]
}

# Dead-letter topics (uno global, DLQ separada por subscription)
resource "google_pubsub_topic" "dlq" {
  name    = "pubsub-dead-letter"
  project = google_project.booster_ai.project_id
  labels = {
    env        = var.environment
    managed_by = "terraform"
    purpose    = "dead-letter"
  }
  message_retention_duration = "2592000s" # 30 días
  depends_on                 = [google_project_service.apis]
}

# =============================================================================
# SUBSCRIPTIONS — pull-based (Cloud Run consumers)
# =============================================================================
# Cada Cloud Run service que consume Pub/Sub define su propia subscription.
# Sin esto el cliente recibe StatusError "Resource not found" al startup y se
# queda en backoff sin procesar ningún mensaje. Caso real: 2026-05-03
# telemetry-processor consumiendo telemetry-events sin subscription creada
# → 0 escrituras a telemetria_puntos por ~10h.

resource "google_pubsub_subscription" "telemetry_events_processor" {
  name    = "telemetry-events-processor-sub"
  topic   = google_pubsub_topic.telemetry_events.name
  project = google_project.booster_ai.project_id

  # 60s permite procesar 1 packet (parse + insert) con margen.
  ack_deadline_seconds = 60

  # 7 días de retención en el broker para tolerar downtime del processor.
  message_retention_duration = "604800s"

  # Subscription perpetua — el processor no debería borrarse sin update aquí.
  expiration_policy {
    ttl = ""
  }

  # DLQ: tras 5 nack/timeout, el packet va a pubsub-dead-letter.
  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  # Retry exponencial entre 10s y 600s.
  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "600s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "telemetry-processor"
  }
}

# F4-4a — Subscription dedicada del worker TED (apps/document-service, 4b).
# DLQ tras 5 nack/timeout, retry exponencial. ADR-085: pull o push según
# var.document_service_push (el mismo flag fija el modo y el mínimo del
# servicio en compute.tf). Cambiar entre pull y push es un update in-place:
# los mensajes retenidos se quedan en la suscripción.
resource "google_pubsub_subscription" "document_uploaded_processor" {
  name    = "document-uploaded-processor-sub"
  topic   = google_pubsub_topic.document_uploaded.name
  project = google_project.booster_ai.project_id

  # En push es lo que Pub/Sub espera la respuesta HTTP, sin extensión de lease.
  # Igual al timeout del request del servicio (compute.tf,
  # local.document_service_request_timeout_s): Pub/Sub no reentrega mientras
  # Cloud Run todavía deja correr el request original. Medido, un decode toma
  # 0,05–0,2 s y el arranque en frío segundos
  # (`.specs/document-service-push/verify.md`). En pull el cliente extiende el
  # lease solo, así que el valor no cambia nada.
  ack_deadline_seconds = local.document_service_request_timeout_s

  # ADR-085 — push al worker.
  #   - Endpoint = URL run.app por defecto del servicio (`uri`): con ingress
  #     INTERNAL_ONLY, el push del mismo proyecto solo entra por una URL run.app
  #     por defecto. Referenciar el módulo además ordena el apply: la revisión
  #     nueva (con DOCUMENT_CONSUMER_MODE) queda lista antes de cambiar la
  #     suscripción.
  #   - Audience = local.cloud_run_document_url, sin path. El servicio la
  #     declara como custom audience (Cloud Run IAM la acepta) y el worker la
  #     exige (PUSH_OIDC_AUDIENCE). Si se omite, Pub/Sub usaría el endpoint con
  #     path.
  dynamic "push_config" {
    for_each = var.document_service_push ? [1] : []
    content {
      push_endpoint = "${module.service_document.url}/pubsub/document-uploaded"
      oidc_token {
        service_account_email = google_service_account.document_push_invoker.email
        audience              = local.cloud_run_document_url
      }
    }
  }

  # 7 días de retención en el broker para tolerar downtime del worker.
  message_retention_duration = "604800s"

  # Subscription perpetua — el worker no debería borrarse sin update aquí.
  expiration_policy {
    ttl = ""
  }

  # DLQ: tras 5 nack/timeout, el mensaje va a pubsub-dead-letter.
  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  # Retry exponencial entre 10s y 600s.
  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "600s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "document-service"
  }

  # El push no se activa hasta que Pub/Sub pueda firmar el OIDC y el SA pueda
  # invocar el servicio; si no, los primeros envíos darían 403 y gastarían
  # intentos de la DLQ.
  depends_on = [
    google_service_account_iam_member.pubsub_document_push_token_creator,
    google_cloud_run_v2_service_iam_member.document_push_invoker,
  ]
}

# Cuenta interna de Pub/Sub (`service-<número>@gcp-sa-pubsub`). GCP no la crea
# al habilitar la API sino con el primer uso, y los permisos de este archivo que
# la nombran fallan en el primer apply de un entorno si todavía no existe
# (arranque de staging, 2026-11-24). Este recurso la pide; si ya existe, la
# devuelve. Los permisos conservan el `member` escrito con el número de
# proyecto y solo declaran la dependencia: referenciar el atributo del recurso
# los haría reemplazarse en un entorno ya creado.
resource "google_project_service_identity" "pubsub" {
  provider = google-beta

  project = google_project.booster_ai.project_id
  service = "pubsub.googleapis.com"

  depends_on = [google_project_service.apis]
}

# ADR-085 — SA con el que Pub/Sub firma el OIDC del push de
# `document-uploaded-processor-sub`. Identidad propia y de mínimo privilegio:
# solo tiene run.invoker sobre booster-ai-document-service, y el worker exige
# este email (PUSH_CALLER_SA, compute.tf). Se crea aunque el flag esté apagado:
# la revisión pull también recibe el email para tener el endpoint listo.
resource "google_service_account" "document_push_invoker" {
  account_id   = "document-push-invoker"
  display_name = "Document uploaded push invoker"
  description  = "SA con el que Pub/Sub firma el OIDC de la push subscription document-uploaded-processor-sub → POST /pubsub/document-uploaded de booster-ai-document-service (ADR-085)."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

# El service agent de Pub/Sub emite los tokens OIDC como `document_push_invoker`.
# Rol acotado a getOpenIdToken (no el Token Creator completo de safety-push, que
# también da access tokens y signBlob/signJwt). Hoy roles/pubsub.serviceAgent
# del proyecto ya trae getOpenIdToken; el binding explícito no depende de ese
# rol administrado por Google.
resource "google_service_account_iam_member" "pubsub_document_push_token_creator" {
  service_account_id = google_service_account.document_push_invoker.name
  role               = "roles/iam.serviceAccountOpenIdTokenCreator"
  member             = "serviceAccount:service-${google_project.booster_ai.number}@gcp-sa-pubsub.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.pubsub]
}

# Único invoker explícito de document-service (public=false). Acotado al
# servicio, no al proyecto.
resource "google_cloud_run_v2_service_iam_member" "document_push_invoker" {
  project  = google_project.booster_ai.project_id
  location = var.region
  name     = module.service_document.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.document_push_invoker.email}"
}

# ADR-085 — reenvío a la DLQ de `document-uploaded-processor-sub`. Pub/Sub solo
# cuenta intentos y reenvía a `pubsub-dead-letter` si su service agent puede
# publicar en el topic de la DLQ y confirmar en la suscripción de origen. Sin
# estos dos bindings (verificado en vivo el 2026-10-21: no existían) un mensaje
# que falla siempre se reintenta hasta vencer a los 7 días, y en push cada
# reintento despierta una instancia. El publisher sobre el topic es compartido,
# pero no habilita el reenvío de otras suscripciones: cada una necesita además
# su propio subscriber.
resource "google_pubsub_topic_iam_member" "dlq_publisher_pubsub_agent" {
  project = google_project.booster_ai.project_id
  topic   = google_pubsub_topic.dlq.name
  role    = "roles/pubsub.publisher"
  member  = "serviceAccount:service-${google_project.booster_ai.number}@gcp-sa-pubsub.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.pubsub]
}

resource "google_pubsub_subscription_iam_member" "document_uploaded_dlq_subscriber" {
  project      = google_project.booster_ai.project_id
  subscription = google_pubsub_subscription.document_uploaded_processor.name
  role         = "roles/pubsub.subscriber"
  member       = "serviceAccount:service-${google_project.booster_ai.number}@gcp-sa-pubsub.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.pubsub]
}

# Wave 2 — Subscriptions para los 4 topics de eventos AVL eventuales.
# Pull-based: el consumer (notification-service / matching-engine /
# trip-state-machine) crea conexión streaming pull al startup.

resource "google_pubsub_subscription" "telemetry_events_safety_p0_notification" {
  name    = "telemetry-events-safety-p0-notification-sub"
  topic   = google_pubsub_topic.telemetry_events_safety_p0.name
  project = google_project.booster_ai.project_id

  # 30s — eventos panic deben acknowledgearse rápido. SMS + push + WhatsApp
  # deberían disparar en < 5s, ack en < 30s con margen.
  ack_deadline_seconds = 30

  # 7 días: si el consumer está caído, no perdemos eventos críticos por
  # retención corta.
  message_retention_duration = "604800s"

  # Subscription perpetua: sin esto, Pub/Sub la borra tras 31 días sin una
  # entrega exitosa ni un cambio, y puede pasar un mes sin eventos P0.
  expiration_policy {
    ttl = ""
  }

  # PUSH → apps/api (safety fan-out P0-G). El consumer NO es notification-service
  # (skeleton) sino el endpoint OIDC en el api.
  #
  # Endpoint = public_api_url (api.boosterchile.com), NO el run.app: el api corre
  # con ingress=INTERNAL_LOAD_BALANCER (ADR-062), así que el push entra por el LB.
  # audience DEBE coincidir con una entrada de API_AUDIENCE (compute.tf) o el
  # endpoint da 401 a cada mensaje — acá usamos public_api_url, que está en
  # API_AUDIENCE. El endpoint además valida email==SAFETY_PUSH_CALLER_SA.
  push_config {
    push_endpoint = "${local.public_api_url}/internal/safety-events"
    oidc_token {
      service_account_email = google_service_account.safety_push_invoker.email
      audience              = local.public_api_url
    }
  }

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  retry_policy {
    # Retry agresivo en eventos panic: empezar a reintentar en 5s.
    minimum_backoff = "5s"
    maximum_backoff = "60s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "api-safety-fanout"
    wave       = "2"
    priority   = "panic"
  }

  depends_on = [google_service_account_iam_member.pubsub_safety_push_token_creator]
}

# SA dedicado con el que Pub/Sub firma el OIDC token de la push subscription
# safety-p0. Identidad distinta y de mínimo privilegio (least privilege): el
# endpoint del api valida `claims.email == SAFETY_PUSH_CALLER_SA` (= este email,
# inyectado en compute.tf).
resource "google_service_account" "safety_push_invoker" {
  account_id   = "safety-push-invoker"
  display_name = "Safety events push invoker"
  description  = "SA con el que Pub/Sub firma el OIDC de la push subscription telemetry-events-safety-p0 → POST /internal/safety-events del api (safety fan-out P0-G)."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

# Para emitir tokens OIDC como `safety_push_invoker`, el service agent de Pub/Sub
# necesita Token Creator sobre ese SA. Requisito de GCP para push + oidc_token.
resource "google_service_account_iam_member" "pubsub_safety_push_token_creator" {
  service_account_id = google_service_account.safety_push_invoker.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${google_project.booster_ai.number}@gcp-sa-pubsub.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.pubsub]
}

# Permitir que el SA invoque booster-ai-api. El api ya es public=true (allUsers
# para CORS preflight); este binding explícito documenta la intención y protege
# si en el futuro se restringe el invoker. Mismo patrón que scheduler_invoker_api.
resource "google_cloud_run_v2_service_iam_member" "safety_push_invoker_api" {
  project    = google_project.booster_ai.project_id
  location   = var.region
  name       = "booster-ai-api"
  role       = "roles/run.invoker"
  member     = "serviceAccount:${google_service_account.safety_push_invoker.email}"
  depends_on = [module.service_api]
}

resource "google_pubsub_subscription" "telemetry_events_security_p1_notification" {
  name    = "telemetry-events-security-p1-notification-sub"
  topic   = google_pubsub_topic.telemetry_events_security_p1.name
  project = google_project.booster_ai.project_id

  ack_deadline_seconds       = 60
  message_retention_duration = "604800s"

  expiration_policy {
    ttl = ""
  }

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "600s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "notification-service"
    wave       = "2"
    priority   = "high"
  }
}

resource "google_pubsub_subscription" "telemetry_events_eco_score_matching" {
  name    = "telemetry-events-eco-score-matching-sub"
  topic   = google_pubsub_topic.telemetry_events_eco_score.name
  project = google_project.booster_ai.project_id

  # Eco Score es agregación batch — ack más relajado.
  ack_deadline_seconds       = 120
  message_retention_duration = "86400s"

  expiration_policy {
    ttl = ""
  }

  dead_letter_policy {
    dead_letter_topic = google_pubsub_topic.dlq.id
    # Pub/Sub mínimo 5 — incrementado de 3 tras API 400 al apply 2026-05-07.
    max_delivery_attempts = 5
  }

  retry_policy {
    minimum_backoff = "30s"
    maximum_backoff = "600s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "matching-engine"
    wave       = "2"
    purpose    = "eco-score-aggregation"
  }
}

resource "google_pubsub_subscription" "telemetry_events_trip_transitions" {
  name    = "telemetry-events-trip-transitions-sub"
  topic   = google_pubsub_topic.telemetry_events_trip_transitions.name
  project = google_project.booster_ai.project_id

  ack_deadline_seconds       = 60
  message_retention_duration = "86400s"

  expiration_policy {
    ttl = ""
  }

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "600s"
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    consumer   = "trip-state-machine"
    wave       = "2"
  }
}
