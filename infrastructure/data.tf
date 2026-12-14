# Data layer — Cloud SQL (Postgres), Memorystore (Redis), Firestore, BigQuery.

# =============================================================================
# VPC — necesario para peering con Cloud SQL privada
# =============================================================================

resource "google_compute_network" "vpc" {
  name                    = "booster-ai-vpc"
  project                 = google_project.booster_ai.project_id
  auto_create_subnetworks = false

  depends_on = [google_project_service.apis]
}

resource "google_compute_subnetwork" "private" {
  name          = "booster-ai-private"
  project       = google_project.booster_ai.project_id
  ip_cidr_range = "10.10.0.0/20"
  region        = var.region
  network       = google_compute_network.vpc.id

  private_ip_google_access = true

  secondary_ip_range {
    range_name    = "gke-pods"
    ip_cidr_range = "10.20.0.0/14"
  }

  secondary_ip_range {
    range_name    = "gke-services"
    ip_cidr_range = "10.24.0.0/20"
  }

  # Trivy IaC: VPC Flow Logs habilitados para audit + investigacion de
  # incidentes (#27). Sampling 0.1 (10% post-DR-deploy 2026-05-13) +
  # 15-min aggregation. Bajado desde 0.5 al detectar que post-deploy DR
  # generaba 1.44 GB/7d solo en flow logs de saw1. 0.1 es suficiente para
  # anomaly detection sobre tráfico estable (sub-1 RPS de Cloud Run);
  # incidentes raros con tráfico spike se siguen viendo. Si necesitamos
  # más resolución para investigar algo específico, subir temporalmente
  # y volver a bajar.
  log_config {
    aggregation_interval = "INTERVAL_15_MIN"
    flow_sampling        = 0.1
    metadata             = "INCLUDE_ALL_METADATA"
  }
}

# VPC peering range para Cloud SQL privada
resource "google_compute_global_address" "private_services" {
  name          = "booster-ai-private-services"
  project       = google_project.booster_ai.project_id
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 16
  network       = google_compute_network.vpc.id
}

# VPC peering range para Cloud Build private worker pool (Trivy IaC #17, #30).
# /24 = 256 IPs, suficiente para builds concurrentes. Distinct de las otras
# subnets del VPC (10.10.0.0/20 primary, 10.30.0.0/20 DR, etc.).
resource "google_compute_global_address" "cloudbuild_pool_range" {
  name          = "booster-cloudbuild-pool-range"
  project       = google_project.booster_ai.project_id
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 24
  network       = google_compute_network.vpc.id
}

# Una sola service networking connection — agregamos el range del pool
# Cloud Build aqui (in-place update sin recrear la connection ni interrumpir
# el peering de Cloud SQL).
resource "google_service_networking_connection" "private_vpc" {
  network = google_compute_network.vpc.id
  service = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [
    google_compute_global_address.private_services.name,
    google_compute_global_address.cloudbuild_pool_range.name,
    # Cloud Build pool DR (us-central1) — sesión 2026-05-13: resuelve el
    # bloqueo de deploy DR (issue #194). Worker pool en mismo region que
    # cluster DR evita el cross-region peering issue del master.
    google_compute_global_address.cloudbuild_pool_range_dr.name,
  ]
}

# Serverless VPC Access para que Cloud Run pueda llegar a Cloud SQL privada + Redis.
# Instance-based sizing (moderno). `throughput` es legacy y conflictúa con `instances`.
resource "google_vpc_access_connector" "serverless" {
  name          = "booster-serverless-vpc"
  project       = google_project.booster_ai.project_id
  region        = var.region
  network       = google_compute_network.vpc.name
  ip_cidr_range = "10.8.0.0/28"
  min_instances = 2
  max_instances = 10

  depends_on = [google_project_service.apis]
}

# =============================================================================
# CLOUD SQL — PostgreSQL 16 con HA regional
# =============================================================================

resource "random_id" "cloudsql_suffix" {
  byte_length = 4
}

resource "google_sql_database_instance" "main" {
  name             = "booster-ai-pg-${random_id.cloudsql_suffix.hex}"
  project          = google_project.booster_ai.project_id
  region           = var.region
  database_version = "POSTGRES_16"

  deletion_protection = true

  settings {
    tier              = var.cloudsql_tier
    edition           = "ENTERPRISE" # ENTERPRISE_PLUS requiere tiers dedicados (db-perf-optimized-*); ENTERPRISE es el default comercial.
    availability_type = var.cloudsql_high_availability ? "REGIONAL" : "ZONAL"
    disk_type         = "PD_SSD"
    disk_size         = 50 # GB inicial
    disk_autoresize   = true

    backup_configuration {
      enabled                        = true
      start_time                     = "06:00" # 06:00 UTC = 03:00 Chile
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7
      backup_retention_settings {
        retained_backups = var.cloudsql_backup_retention_days
      }
    }

    ip_configuration {
      ipv4_enabled    = false # solo IP privada
      private_network = google_compute_network.vpc.id
      ssl_mode        = "ENCRYPTED_ONLY"
    }

    database_flags {
      name  = "log_statement"
      value = "ddl" # audit de schema changes
    }

    # Habilita IAM database authentication. Permite que users / SAs IAM
    # se conecten via cloud-sql-proxy --auto-iam-authn sin password,
    # autenticando con OAuth tokens. Reemplaza el modelo password-based
    # para operadores humanos (devs ops, db admins). El password-based
    # `booster_app` se mantiene para que los Cloud Run services usen
    # DATABASE_URL clásico via Secret Manager.
    database_flags {
      name  = "cloudsql.iam_authentication"
      value = "on"
    }

    # Trivy IaC: logging granular para audit + troubleshooting (#21-25).
    # Estos flags impactan tamano de logs en Cloud Logging — costo modesto
    # en piloto, pero visible. Si en produccion crece mucho, considerar
    # desactivar log_temp_files (el mas verboso) o subir el threshold.
    database_flags {
      name  = "log_checkpoints"
      value = "on"
    }
    database_flags {
      name  = "log_lock_waits"
      value = "on"
    }
    database_flags {
      # -1 = desactivado (no loguea spills a disco). >0 = solo si el spill excede
      # ese tamano (KB). Bajado de "0" (loguear TODO spill) a "-1" en pre-comercial
      # por costo de Cloud Logging; subir a un umbral en KB para investigar spills.
      # Ver .specs/cost-optimization-precomercial.
      name  = "log_temp_files"
      value = "-1"
    }

    insights_config {
      query_insights_enabled  = true
      query_string_length     = 1024
      record_application_tags = true
      record_client_address   = false # PII: no loguear IPs
    }

    maintenance_window {
      day          = 7 # Domingo
      hour         = 5 # 05:00 UTC = 02:00 Chile
      update_track = "stable"
    }

    user_labels = {
      env        = var.environment
      managed_by = "terraform"
    }
  }

  depends_on = [google_service_networking_connection.private_vpc]

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [settings[0].disk_size] # autoresize maneja esto
  }
}

resource "google_sql_database" "booster_ai" {
  name     = "booster_ai"
  instance = google_sql_database_instance.main.name
  project  = google_project.booster_ai.project_id
}

# Contraseña vieja, ya sin uso: nada la referencia. Se queda en la config hasta
# que staging y prod hayan aplicado el despliegue endurecido. Si sale antes, su
# destroy (o un bloque `removed`, que arma el mismo nodo) queda detrás de la
# actualización de `google_sql_user.app`, mientras la versión depuesta de
# `database_url` (create_before_destroy) espera a los servicios: Terraform
# cierra un ciclo y el plan falla («Error: Cycle», drift check del 2026-12-14).
# Tras ese apply ningún recurso depende de ella en el state, y un PR aparte la
# quita sin ciclo (runbook despliegue-endurecido, §6). No tocar sus argumentos:
# un cambio la reemplaza y vuelve el ciclo. Su valor ya no es la contraseña de
# la base: el apply la cambia por la efímera de abajo.
resource "random_password" "pg_app_password" {
  length           = 32
  special          = true
  override_special = "!-_.~"
}

# Contraseña de `booster_app`, efímera: no queda en el state ni en el plan
# (antes `resource "random_password"`, cuyo `result` el state guardaba en texto
# plano junto con `google_sql_user.app.password` y el `secret_data` de
# `database_url`). Se genera en cada plan/apply, pero solo se escribe cuando
# cambia var.pg_app_password_version: los atributos *_wo se envían a la API
# únicamente en ese caso. Spec .specs/despliegue-endurecido.
ephemeral "random_password" "pg_app_password" {
  # 32 chars, ~190 bits entropía con este alfabeto (62 alphanum + 4 safe).
  # `override_special` restringe los specials a chars URL-safe (RFC 3986
  # unreserved + algunos sub-delims sin riesgo) — evita que `urlencode()`
  # del DATABASE_URL produzca `%XX` que algunos drivers Postgres (notablemente
  # `pg` de Node) NO decodifican antes de pasar el password a Postgres,
  # causando `password authentication failed`. Excluidos a propósito:
  #   : / ? # @ & = % + " ' \ space  → rompen URL parser
  #   $ ^ * ( ) [ ] { } < > , ;       → ambiguos según driver
  length           = 32
  special          = true
  override_special = "!-_.~"
}

resource "google_sql_user" "app" {
  name     = "booster_app"
  instance = google_sql_database_instance.main.name
  project  = google_project.booster_ai.project_id

  # Solo escritura: Terraform la manda a Cloud SQL cuando cambia la versión y
  # no la guarda. La misma apply escribe la URL del secreto `database-url` con
  # la misma contraseña (ver `database_url` abajo, que depende de este recurso).
  password_wo         = ephemeral.random_password.pg_app_password.result
  password_wo_version = var.pg_app_password_version
}

# IAM users con acceso a la DB. Cada operador agregar su email acá.
# Conexión via cloud-sql-proxy --auto-iam-authn (sin password).
# El postgres role que se crea tiene el mismo nombre que el email truncado
# (ver Cloud SQL docs). Por defecto solo CONNECT a la DB; permisos extra
# se asignan via GRANT directo en SQL una vez creado.
locals {
  db_iam_operators = [
    "dev@boosterchile.com",
  ]
}

resource "google_sql_user" "iam_operators" {
  for_each = toset(local.db_iam_operators)
  name     = each.value
  type     = "CLOUD_IAM_USER"
  instance = google_sql_database_instance.main.name
  project  = google_project.booster_ai.project_id
  # Sin password: autenticación via IAM token.
  #
  # Trivy AVD-GCP-0008: este resource crea Postgres roles individuales que
  # mapean a la identidad del operador (cloud-sql-proxy --auto-iam-authn
  # autentica con OAuth token del user). API GCP NO acepta grupos aqui —
  # cada miembro del engineers_group que necesite acceso DB se agrega
  # manualmente a local.db_iam_operators. .trivyignore documenta que esta
  # regla en este archivo es false-positive (Cloud SQL IAM API limit).
}

# Trivy AVD-GCP-0008: bindings a nivel proyecto migrados a engineers_group.
# El cloud-sql-proxy de cada operador autentica con su OAuth token; la
# membresia del grupo determina si el token es aceptado. Onboarding =
# agregar miembro al grupo + 1 entry en local.db_iam_operators (sin
# terraform apply). Offboarding inverso.
resource "google_project_iam_member" "engineers_cloudsql_client" {
  project = google_project.booster_ai.project_id
  role    = "roles/cloudsql.client"
  member  = "group:${var.engineers_group}"
}

resource "google_project_iam_member" "engineers_cloudsql_instanceuser" {
  project = google_project.booster_ai.project_id
  role    = "roles/cloudsql.instanceUser"
  member  = "group:${var.engineers_group}"
}

# Guardar la URL con la contraseña en Secret Manager. Rotación: subir
# var.pg_app_password_version (docs/runbooks/despliegue-endurecido.md).
#
# urlencode() en el password evita que chars reservados de URL (`:`, `?`,
# `*`, `}`, etc.) rompan el parser zod del API. libpq decodifica el
# percent-encoding al leer la URL, así que Cloud SQL sigue autenticando
# contra el password literal sin cambios.
#
# uselibpqcompat=true&sslmode=require: pg v9+/pg-connection-string v3+
# tratan `sslmode=require` como `verify-full` (validación estricta del CA),
# pero Cloud SQL usa un CA interno que no está en el trust store de Node →
# UNABLE_TO_VERIFY_LEAF_SIGNATURE. Con `uselibpqcompat=true` el driver
# vuelve a la semántica clásica de libpq (encrypted-but-unverified), que
# es aceptable porque la conexión va por VPC privada hacia Cloud SQL.
# Para verify-full real habría que montar el server CA de Cloud SQL como
# secret y pasar sslrootcert= — task de hardening pendiente (#TODO).
#
# Solo escritura (secret_data_wo): la URL no queda en el state. Al cambiar
# var.pg_app_password_version se crea una versión nueva del secreto (la vieja
# se borra después, create_before_destroy) con la contraseña que la misma apply
# acaba de poner en Cloud SQL. Los servicios montan `database-url` en
# `latest`, que Cloud Run resuelve al arrancar cada instancia: las instancias
# vivas siguen con la URL vieja hasta que se crea una revisión nueva. Rotación:
# docs/runbooks/despliegue-endurecido.md.
resource "google_secret_manager_secret_version" "database_url" {
  secret = google_secret_manager_secret.secrets["database-url"].id
  secret_data_wo = format(
    "postgresql://%s:%s@%s:5432/%s?sslmode=require&uselibpqcompat=true",
    google_sql_user.app.name,
    urlencode(ephemeral.random_password.pg_app_password.result),
    google_sql_database_instance.main.private_ip_address,
    google_sql_database.booster_ai.name,
  )
  secret_data_wo_version = var.pg_app_password_version

  lifecycle {
    create_before_destroy = true
    # Con secret_data_wo Terraform no ve cambios en la URL. Si se recrea la
    # instancia (IP nueva), la base o el usuario (que al crearse recibe la
    # contraseña efímera de esa apply), la versión se recrea en la misma apply
    # con los datos nuevos. Un reemplazo del usuario que no cambie su id (p. ej.
    # solo `type`) no lo dispara: si el plan muestra replace de
    # google_sql_user.app, subir también pg_app_password_version.
    replace_triggered_by = [
      google_sql_database_instance.main.private_ip_address,
      google_sql_database.booster_ai.id,
      google_sql_user.app.id,
    ]
  }
}

# =============================================================================
# MEMORYSTORE REDIS
# =============================================================================

# Version del secret `redis-auth`: el auth_string de Memorystore. Auto-derivado
# del recurso (NO un placeholder) — patrón idéntico a `database_url`, evita el
# modo de falla de INC-2026-06-19 (placeholder que no matchea formato). Mueve el
# auth_string de un plaintext env var (visible en la config de la revisión Cloud
# Run) a un secret-mount. El runtime SA ya tiene secretAccessor a nivel proyecto
# (security.tf:312), así que los 7 services lo leen sin IAM extra.
resource "google_secret_manager_secret_version" "redis_auth" {
  secret      = google_secret_manager_secret.secrets["redis-auth"].id
  secret_data = google_redis_instance.main.auth_string
}

resource "google_redis_instance" "main" {
  name           = "booster-ai-redis"
  project        = google_project.booster_ai.project_id
  tier           = var.redis_tier
  memory_size_gb = var.redis_memory_gb
  region         = var.region
  redis_version  = "REDIS_7_2"

  authorized_network = google_compute_network.vpc.id
  connect_mode       = "PRIVATE_SERVICE_ACCESS"

  auth_enabled            = true
  transit_encryption_mode = "SERVER_AUTHENTICATION"

  maintenance_policy {
    weekly_maintenance_window {
      day = "SUNDAY"
      start_time {
        hours   = 5
        minutes = 0
      }
    }
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  depends_on = [google_service_networking_connection.private_vpc]
}

# =============================================================================
# FIRESTORE — Native mode, para real-time sync (ADR-005)
# =============================================================================

resource "google_firestore_database" "default" {
  project     = google_project.booster_ai.project_id
  name        = "(default)"
  location_id = "southamerica-east1" # Firestore no tiene región Chile, más cercana es SP
  type        = "FIRESTORE_NATIVE"

  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  deletion_policy                   = "DELETE_PROTECTION_ENABLED"

  depends_on = [google_project_service.apis]
}

# =============================================================================
# BIGQUERY — Datasets para telemetría, ESG, matching, observatorio
# =============================================================================

resource "google_bigquery_dataset" "telemetry" {
  dataset_id  = "telemetry"
  project     = google_project.booster_ai.project_id
  location    = var.region
  description = "Telemetría histórica de vehículos Teltonika (ADR-005)"

  default_table_expiration_ms = null # retención indefinida, gestionada por queries
  delete_contents_on_destroy  = false

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  # Sin esto el primer apply de un entorno los crea antes de que la API de
  # BigQuery termine de habilitarse (tropiezo del arranque de staging).
  depends_on = [google_project_service.apis]
}

resource "google_bigquery_dataset" "esg_analytics" {
  dataset_id  = "esg_analytics"
  project     = google_project.booster_ai.project_id
  location    = var.region
  description = "Métricas ESG GLEC v3.0 + certificados emitidos"

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  # Sin esto el primer apply de un entorno los crea antes de que la API de
  # BigQuery termine de habilitarse (tropiezo del arranque de staging).
  depends_on = [google_project_service.apis]
}

resource "google_bigquery_dataset" "matching" {
  dataset_id  = "matching"
  project     = google_project.booster_ai.project_id
  location    = var.region
  description = "Decisiones del matching engine — auditabilidad (ADR-004)"

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  # Sin esto el primer apply de un entorno los crea antes de que la API de
  # BigQuery termine de habilitarse (tropiezo del arranque de staging).
  depends_on = [google_project_service.apis]
}

resource "google_bigquery_dataset" "observatory" {
  dataset_id  = "observatory"
  project     = google_project.booster_ai.project_id
  location    = var.region
  description = "Observatorio urbano de flujos de transporte (ADR-012)"

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  # Sin esto el primer apply de un entorno los crea antes de que la API de
  # BigQuery termine de habilitarse (tropiezo del arranque de staging).
  depends_on = [google_project_service.apis]
}

resource "google_bigquery_dataset" "audit" {
  dataset_id  = "audit"
  project     = google_project.booster_ai.project_id
  location    = var.region
  description = "Audit log estructurado (ADR-011). Retención 7 años."

  labels = {
    env        = var.environment
    managed_by = "terraform"
  }

  # Sin esto el primer apply de un entorno los crea antes de que la API de
  # BigQuery termine de habilitarse (tropiezo del arranque de staging).
  depends_on = [google_project_service.apis]
}

# =============================================================================
# IAP BASTION — Capa 1 del ADR-013 (acceso humano a Cloud SQL privada)
# =============================================================================
# VM e2-micro sin IP pública en booster-ai-private. Corre cloud-sql-proxy
# como systemd service. Operadores hacen `gcloud compute start-iap-tunnel`
# desde su laptop al puerto 5432 del bastion → proxy termina TLS hacia la
# instancia privada. Auth IAM-database al rol Postgres pasa el token del
# operador como password (per-laptop, audit per-usuario en pg_audit).
module "db_bastion" {
  source = "./modules/iap-bastion"

  project_id            = google_project.booster_ai.project_id
  region                = var.region
  zone                  = "${var.region}-a"
  network               = google_compute_network.vpc.self_link
  subnet                = google_compute_subnetwork.private.self_link
  service_account_email = google_service_account.db_bastion.email

  # Trivy IaC AVD-GCP-0040: CMEK para boot disk del bastion.
  disk_encryption_kms_key_self_link = google_kms_crypto_key.compute_disk.id

  cloudsql_instance_connection_name = google_sql_database_instance.main.connection_name

  # Trivy AVD-GCP-0008: bastion IAP + osLogin via grupo engineers@.
  # Onboarding/offboarding sin terraform apply (se gestiona en Workspace).
  iap_principals = ["group:${var.engineers_group}"]

  labels = {
    env = var.environment
  }

  depends_on = [google_kms_crypto_key_iam_member.gce_disk_encrypter]
}
