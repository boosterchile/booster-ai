# IAM — humanos + service accounts + Workload Identity Federation.
# Cumple ADR-010 Booster 2.0: IAM humana gestionada via IaC, no consola.

# =============================================================================
# HUMANOS — Owners via IaC
# =============================================================================

resource "google_project_iam_member" "human_owners" {
  for_each = var.human_owners
  project  = google_project.booster_ai.project_id
  role     = "roles/owner"
  member   = each.key

  depends_on = [google_project_service.apis]
}

# NOTA: roles/orgpolicy.policyAdmin NO se puede grantear a nivel proyecto
# (Google API limitation). Para que dev@ maneje overrides de org policy
# desde Terraform, contacto@ (org admin) debe otorgarlo a nivel
# organización con:
#
#   gcloud organizations add-iam-policy-binding 435506363892 \
#     --member="user:dev@boosterchile.com" \
#     --role="roles/orgpolicy.policyAdmin"
#
# Esto es one-time setup. Una vez hecho, terraform apply de dev@ puede
# gestionar google_org_policy_policy en este proyecto.

# =============================================================================
# SERVICE ACCOUNTS — runtime + deployer
# =============================================================================

# SA que usan los Cloud Run services en runtime (workload identity nativo).
# ADR-009 del 2.0: Maps Platform via OAuth, sin API keys. Fleet Engine via serviceSuperUser.
resource "google_service_account" "cloud_run_runtime" {
  account_id   = "booster-cloudrun-sa"
  display_name = "Booster Cloud Run Runtime Service Account"
  description  = "Identidad de runtime para todos los Cloud Run services de Booster AI."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

locals {
  cloud_run_runtime_roles = [
    # Secret Manager (runtime pull de secrets)
    "roles/secretmanager.secretAccessor",
    # Cloud SQL connector (directo desde Cloud Run)
    "roles/cloudsql.client",
    # Pub/Sub (publish + consume)
    "roles/pubsub.publisher",
    "roles/pubsub.subscriber",
    # Firestore
    "roles/datastore.user",
    # BigQuery
    "roles/bigquery.dataEditor",
    "roles/bigquery.jobUser",
    # Cloud Storage
    "roles/storage.objectUser",
    # KMS (encrypt/decrypt con CMEK)
    "roles/cloudkms.cryptoKeyEncrypterDecrypter",
    # Document AI (ADR-007)
    "roles/documentai.apiUser",
    # Vertex AI (Gemini + embeddings)
    "roles/aiplatform.user",
    # Maps Platform OAuth (ADR-009 del 2.0)
    "roles/serviceusage.serviceUsageConsumer",
    # "roles/fleetengine.serviceSuperUser",  # Requiere Fleet Engine API habilitada.
    #                                          Re-enable cuando se obtenga acuerdo comercial.
    # Firebase Admin SDK
    "roles/firebase.admin",
    "roles/firebaseauth.admin",
    # Cloud Trace + Monitoring (instrumentation automática)
    "roles/cloudtrace.agent",
    "roles/monitoring.metricWriter",
    "roles/logging.logWriter",
    # Observability dashboard (spec 2026-05-13) — read time series via API.
    # metricWriter solo permite write; viewer es el read mínimo necesario
    # para /admin/observability/usage/cloud-run|cloud-sql.
    "roles/monitoring.viewer",
  ]
}

resource "google_project_iam_member" "cloud_run_runtime_bindings" {
  for_each = toset(local.cloud_run_runtime_roles)
  project  = google_project.booster_ai.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.cloud_run_runtime.email}"
}

# Permitir que el cloud_run runtime SA emita signed URLs v4 firmando con
# su propia identidad vía IAM signBlob API. Sin esto, @google-cloud/storage
# `bucket.file().getSignedUrl({version:'v4'})` falla con:
#   Permission 'iam.serviceAccounts.signBlob' denied
# Self-binding (NO project-wide) — la SA solo puede signBlob para sí
# misma, no impersonar otras SA. Mínimo privilegio.
# P3.f: necesario para POST /assignments/:id/messages/photo-upload-url
# (PUT signed URL) y POST /assignments/:id/messages/:msgId/photo-url
# (READ signed URL). Detectado durante smoke E2E con Felipe — endpoint
# devolvía 500 unhandled error en runtime.
resource "google_service_account_iam_member" "cloudrun_self_signer" {
  service_account_id = google_service_account.cloud_run_runtime.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.cloud_run_runtime.email}"
}

# Observability dashboard (spec 2026-05-13) — SA dedicada con surface
# area minimal: solo se usa para impersonar al Workspace admin via DWD
# y leer seats + licencias. NO se le crea JSON key (cumple org policy
# `iam.disableServiceAccountKeyCreation`). El runtime SA tiene
# `serviceAccountTokenCreator` sobre ella, así que puede llamar
# IAM Credentials `signJwt` para producir el JWT DWD on-the-fly.
#
# Pre-condición operativa: autorizar el oauth2ClientId de esta SA en
# admin.google.com → Security → API Controls → Domain-wide Delegation
# con los scopes admin.directory.user.readonly + apps.licensing.
# Runbook: docs/runbooks/2026-05-13-workspace-admin-sdk-setup.md
resource "google_service_account" "observability_workspace_reader" {
  account_id   = "observability-workspace-reader"
  display_name = "Observability Workspace Reader"
  description  = "Lee seats + licencias Workspace via Admin SDK DWD. Solo-lectura. Usado por /admin/observability/usage. Zero-key (signJwt via IAM Credentials)."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

resource "google_service_account_iam_member" "cloudrun_can_impersonate_workspace_reader" {
  service_account_id = google_service_account.observability_workspace_reader.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.cloud_run_runtime.email}"
}

# Custom role mínimo para que el SA Cloud Run pueda crear/borrar
# subscriptions efímeras del chat SSE (P3.b). Los roles standard
# pubsub.publisher/pubsub.subscriber NO incluyen subscriptions.create
# (que es un permiso project-level — Pub/Sub modela subscriptions como
# recursos del proyecto, no del topic).
#
# No usamos roles/pubsub.editor porque incluye topics.delete /
# topics.update — peligroso aunque sea sobre 1 topic; el blast radius
# de un bug podría borrar el topic chat-messages y romper el realtime
# para todos. Custom role limitado a subscriptions es estrictamente
# lo necesario.
resource "google_project_iam_custom_role" "chat_subscription_manager" {
  role_id     = "chatSubscriptionManager"
  title       = "Chat SSE Subscription Manager"
  description = "Permite create/delete/consume de subscriptions Pub/Sub efímeras (P3.b chat SSE). Sin permisos sobre topics."
  project     = google_project.booster_ai.project_id
  permissions = [
    "pubsub.subscriptions.create",
    "pubsub.subscriptions.delete",
    "pubsub.subscriptions.get",
    "pubsub.subscriptions.consume",
  ]
  stage = "GA"
}

resource "google_project_iam_member" "cloud_run_chat_subscription_manager" {
  project = google_project.booster_ai.project_id
  role    = google_project_iam_custom_role.chat_subscription_manager.id
  member  = "serviceAccount:${google_service_account.cloud_run_runtime.email}"
}

# SA para deploys desde GitHub Actions via WIF.
# NO Owner — solo permisos para deploy. Mínimo privilegio.
resource "google_service_account" "github_deployer" {
  account_id   = "github-deployer"
  display_name = "GitHub Actions Deployer (via WIF)"
  description  = "Service account impersonated por GitHub Actions para deploy a Cloud Run. Ver ADR-010 del 2.0."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

locals {
  github_deployer_roles = [
    # run.developer y no run.admin: el pipeline solo hace `services update`,
    # `update-traffic` y `describe` (cloudbuild.production.yaml). run.admin
    # sumaba run.services.setIamPolicy, con el que un workflow podía abrir un
    # servicio a allUsers. Spec .specs/despliegue-endurecido.
    "roles/run.developer",             # Deploy a Cloud Run
    "roles/cloudbuild.builds.editor",  # Trigger Cloud Build
    "roles/cloudbuild.workerPoolUser", # Usar el private worker pool (PR #68)
    "roles/artifactregistry.writer",   # Push Docker images
    # roles/iam.serviceAccountUser REMOVIDO del project-level (Trivy IaC
    # AVD-GCP-0008 — too broad; permitia impersonar CUALQUIER SA del proyecto).
    # Reemplazado por google_service_account_iam_member.github_can_impersonate_runtime
    # mas abajo, que da iam.serviceAccountUser solo sobre cloud_run_runtime.
    # roles/storage.objectAdmin REMOVIDO del project-level (spec
    # despliegue-endurecido): daba lectura y escritura de todos los objetos de
    # todos los buckets. La cuenta solo usa el bucket de fuentes de Cloud Build,
    # y los permisos sobre ese bucket están en cloudbuild.tf.
    "roles/serviceusage.serviceUsageConsumer", # Attribution de quota al usar APIs
    "roles/container.developer",               # Deploy a GKE (telemetry gateway)
    "roles/logging.viewer",                    # Leer logs de Cloud Build (gcloud builds submit los streamea)
    "roles/logging.logWriter",                 # Escribir logs del build a Cloud Logging
    # gcloud artifacts docker images describe (deploy-canary) lista occurrences
    # de Container Analysis. Reemplaza el PR #787, absorbido en este reconcile.
    "roles/containeranalysis.occurrences.viewer",
    # SEC-001 boundary-closure T10 (SC-G7): `roles/cloudfunctions.viewer`
    # REMOVIDO — existía solo para el workflow sprint-2c-b-deploy-gate.yml
    # (gcloud functions describe beforeCreate), decomisado con la blocking
    # function (ADR-057). No quedan Cloud Functions en el proyecto.
  ]
}

resource "google_project_iam_member" "github_deployer_bindings" {
  for_each = toset(local.github_deployer_roles)
  project  = google_project.booster_ai.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.github_deployer.email}"
}

# github-deployer puede impersonar SOLO cloud_run_runtime (no puede impersonar
# cualquier SA del proyecto)
resource "google_service_account_iam_member" "github_can_impersonate_runtime" {
  service_account_id = google_service_account.cloud_run_runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.github_deployer.email}"
}

# github-deployer puede actuar como SI MISMO. Necesario porque
# cloudbuild.production.yaml declara `serviceAccount: .../github-deployer@...`
# (Cloud Build corre el build "como github-deployer"), y actAs de uno mismo
# requiere binding explicito de roles/iam.serviceAccountUser desde que se
# scopeo el rol project-wide en PR #70.
#
# Sin este binding, gcloud builds submit falla con:
#   ERROR: PERMISSION_DENIED: caller does not have permission to act as
#   service account .../github-deployer@...
#
# Mantiene el aislamiento de PR #70 (no abre actAs sobre otros SAs del
# proyecto), solo permite la self-impersonation que el build necesita.
resource "google_service_account_iam_member" "github_deployer_self_impersonate" {
  service_account_id = google_service_account.github_deployer.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.github_deployer.email}"
}

# =============================================================================
# GKE Autopilot Default Compute SA — necesita pull de Artifact Registry
# =============================================================================
# El kubelet de GKE Autopilot corre con el Compute Engine default SA
# (<project_number>-compute@developer.gserviceaccount.com) salvo que se
# configure un node SA custom. En projects nuevos (post-mayo 2024) este SA
# NO tiene roles default, así que sin esto los pods quedan en
# ImagePullBackOff al intentar pullear imágenes desde Artifact Registry.
resource "google_project_iam_member" "compute_default_sa_artifact_reader" {
  project = google_project.booster_ai.project_id
  role    = "roles/artifactregistry.reader"
  member  = "serviceAccount:${google_project.booster_ai.number}-compute@developer.gserviceaccount.com"
}

# =============================================================================
# IAP BASTION SA — Capa 1 del ADR-013
# =============================================================================
# SA dedicada para el bastion VM. cloud-sql-proxy en el bastion la usa para
# autenticarse contra la Admin API de Cloud SQL (cloudsql.client) y
# establecer el túnel TLS hacia la instancia privada. La auth IAM-database
# del operador al rol Postgres se hace per-laptop con su propio access
# token — el bastion SA NO conoce esa identidad.
resource "google_service_account" "db_bastion" {
  account_id   = "db-bastion-sa"
  display_name = "Booster AI DB Bastion (IAP)"
  description  = "Identidad del bastion VM que sirve cloud-sql-proxy a operadores via IAP TCP."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

locals {
  db_bastion_roles = [
    "roles/cloudsql.client",         # Cloud SQL Admin API + establecer tunel TLS
    "roles/logging.logWriter",       # journalctl → Cloud Logging
    "roles/monitoring.metricWriter", # métricas de la VM
  ]
}

resource "google_project_iam_member" "db_bastion_bindings" {
  for_each = toset(local.db_bastion_roles)
  project  = google_project.booster_ai.project_id
  role     = each.value
  member   = "serviceAccount:${google_service_account.db_bastion.email}"
}

# =============================================================================
# WORKLOAD IDENTITY FEDERATION — GitHub → GCP sin SA keys
# Lección de SEC-2026-04-01: nunca más descargar keys JSON.
# =============================================================================

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github-actions"
  display_name              = "GitHub Actions"
  description               = "Federated identity pool para GitHub Actions del repo boosterchile/booster-ai"
  project                   = google_project.booster_ai.project_id
  depends_on                = [google_project_service.apis]
}

# Quién puede pedir un token (spec .specs/despliegue-endurecido):
#   - El provider acepta solo tokens de este repo emitidos para un job que
#     corre sobre `refs/heads/main` (y, si var.github_repository_id no está
#     vacío, con ese ID numérico, que no se reutiliza si el repo se borra y
#     otro toma el nombre). Ningún uso legítimo corre en otra rama: release.yml,
#     release-on-request.yml, release-staging.yml y terraform-drift.yml corren
#     en main (los workflow_dispatch se lanzan con --ref main).
#   - Cada SA filtra además por un atributo propio: el deployer, por el
#     Environment de GitHub (que tiene el gate humano); el drift, por el
#     archivo de workflow que lo usa.
locals {
  github_main_ref = "refs/heads/main"
  github_condition_repo_id = (
    var.github_repository_id == ""
    ? ""
    : " && assertion.repository_id == \"${var.github_repository_id}\""
  )
  # Environment de GitHub de los jobs de deploy de cada entorno:
  # release.yml y release-on-request.yml usan `production`;
  # release-staging.yml usa `staging`.
  github_deploy_environment = {
    prod    = "production"
    staging = "staging"
    dev     = "dev"
  }[var.environment]
  # job_workflow_ref del único workflow que usa el SA de drift.
  github_drift_workflow_ref = "${var.github_repository}/.github/workflows/terraform-drift.yml@${local.github_main_ref}"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub OIDC"
  project                            = google_project.booster_ai.project_id

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.actor"         = "assertion.actor"
    "attribute.repository"    = "assertion.repository"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.ref"           = "assertion.ref"
    "attribute.ref_type"      = "assertion.ref_type"
    # Environment de GitHub del job; "none" si el job no declara uno (el
    # claim no viene en el token).
    "attribute.environment" = "has(assertion.environment) ? assertion.environment : \"none\""
    # Archivo de workflow del job, con su ref:
    # <owner>/<repo>/.github/workflows/<archivo>@<ref>.
    "attribute.workflow" = "assertion.job_workflow_ref"
  }

  # CRÍTICO: solo nuestro repo y solo jobs sobre main. Sin el repo, cualquier
  # repo de GitHub podría obtener tokens; sin la rama, cualquier rama del repo
  # (un PR que agrega un workflow con id-token: write) podía pedir uno.
  attribute_condition = "assertion.repository == \"${var.github_repository}\" && assertion.ref == \"${local.github_main_ref}\"${local.github_condition_repo_id}"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Solo los jobs que corren en el Environment de deploy del entorno
# (`production` en prod, `staging` en staging) asumen github-deployer. El
# Environment `production` exige aprobación humana, así que ningún job llega a
# esta cuenta en prod sin pasar por el gate. Antes bastaba con ser del repo.
resource "google_service_account_iam_member" "wif_to_deployer" {
  service_account_id = google_service_account.github_deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.environment/${local.github_deploy_environment}"

  # El member nuevo es otro binding: se crea antes de borrar el anterior para
  # que no haya un instante sin ninguno. depends_on: el atributo
  # `environment` solo existe cuando el provider ya tiene el mapping nuevo; si
  # el update del provider falla, el apply se corta antes de tocar el binding.
  lifecycle {
    create_before_destroy = true
  }
  depends_on = [google_iam_workload_identity_pool_provider.github]
}

# -----------------------------------------------------------------------------
# Terraform drift check — SA dedicado READ-ONLY (#412, issue #410 remediación #4)
# -----------------------------------------------------------------------------
# Least-privilege: corre `terraform plan -detailed-exitcode` en el workflow
# terraform-drift.yml. NO se le da write. roles/viewer cubre la mayoría de los
# reads; los 2 que viewer NO incluye (redis auth_string e IAP IAM policy) van en
# un custom role acotado en vez de redis.editor/iap.admin (que darían write).
resource "google_service_account" "terraform_drift" {
  account_id   = "terraform-drift"
  display_name = "Terraform drift check (read-only, #412)"
  project      = google_project.booster_ai.project_id
}

resource "google_project_iam_custom_role" "drift_extra_reads" {
  role_id     = "driftExtraReads"
  title       = "Terraform Drift — extra reads"
  description = "Reads sensibles que los roles read-only no incluyen, para refrescar el plan completo (drift check)."
  project     = google_project.booster_ai.project_id
  permissions = [
    "redis.instances.getAuthString",    # refresca google_redis_instance.auth_string (no está en ningún rol read-only)
    "iap.tunnelInstances.getIamPolicy", # refresca google_iap_tunnel_instance_iam_member (redundante con securityReviewer, defensivo)
    "storage.buckets.getIamPolicy",     # refresca google_storage_bucket_iam_member (securityReviewer NO lo cubre para GCS)
  ]
}

# Roles read-only del SA drift. Un `terraform plan` completo necesita:
#   - viewer: get/list de recursos
#   - iam.securityReviewer: *.getIamPolicy (buckets, SAs, iap, pubsub, kms, ...)
#   - serviceusage.serviceUsageConsumer: serviceusage.services.use (API calls)
# Ninguno otorga write.
resource "google_project_iam_member" "terraform_drift_read_roles" {
  for_each = toset([
    "roles/viewer",
    "roles/iam.securityReviewer",
    "roles/serviceusage.serviceUsageConsumer",
  ])
  project = google_project.booster_ai.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.terraform_drift.email}"
}

resource "google_project_iam_member" "terraform_drift_extra_reads" {
  project = google_project.booster_ai.project_id
  role    = google_project_iam_custom_role.drift_extra_reads.id
  member  = "serviceAccount:${google_service_account.terraform_drift.email}"
}

# Lectura del state remoto (backend GCS)
resource "google_storage_bucket_iam_member" "terraform_drift_state" {
  bucket = var.tfstate_bucket
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.terraform_drift.email}"
}

# Solo terraform-drift.yml (en main, por la condición del provider) asume el
# SA de drift. Antes cualquier workflow del repo podía, y el SA lee el state de
# prod, que guarda secretos.
resource "google_service_account_iam_member" "wif_to_drift" {
  service_account_id = google_service_account.terraform_drift.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.workflow/${local.github_drift_workflow_ref}"

  # Igual que wif_to_deployer: después del mapping nuevo del provider.
  lifecycle {
    create_before_destroy = true
  }
  depends_on = [google_iam_workload_identity_pool_provider.github]
}

# -----------------------------------------------------------------------------
# Sesiones de Claude Code en la nube — SA READ-ONLY (ADR-086, spec acceso-gcp-sesiones-nube)
# -----------------------------------------------------------------------------
# Identidad con la que las sesiones en la nube leen GCP (gcloud, bq, REST).
# Su llave JSON se crea a mano y se carga como Network secret del entorno de
# Claude: el proxy de Anthropic firma cada request y el contenedor nunca ve la
# llave. La llave NO se gestiona en Terraform (quedaría en el state). Es el
# único SA del proyecto con llave; la excepción de org policy está en
# org-policies.tf (allow_sa_keys).
#
# roles/billing.viewer sobre la cuenta de facturación se otorga por gcloud
# (runbook de la spec §4): el SA de drift no lee IAM de facturación.
resource "google_service_account" "claude_cloud_readonly" {
  account_id   = "claude-cloud-readonly"
  display_name = "Claude Code cloud sessions (read-only)"
  description  = "Lectura de GCP para sesiones de Claude Code en la nube. Llave solo en el proxy de Anthropic. Spec .specs/acceso-gcp-sesiones-nube."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

# Solo lectura. Ninguno otorga write ni lee payloads de Secret Manager:
#   - viewer: get/list de recursos, logs y datasets (incluye el billing export)
#   - bigquery.jobUser: correr queries (bq query) en el proyecto
#   - serviceusage.serviceUsageConsumer: serviceusage.services.use (API calls)
resource "google_project_iam_member" "claude_cloud_readonly_roles" {
  for_each = toset([
    "roles/viewer",
    "roles/bigquery.jobUser",
    "roles/serviceusage.serviceUsageConsumer",
  ])
  project = google_project.booster_ai.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.claude_cloud_readonly.email}"
}

# -----------------------------------------------------------------------------
# Cursor Cloud Agent — Cloud Scheduler
# -----------------------------------------------------------------------------
# Autorización PO (Felipe Vicencio, 2026-11-15): «ampliar entonces» — ampliar
# IAM de cursor-agent@ para poder aplicar el job
# google_cloud_scheduler_job.vehiculo_pendiente_recordatorio (y crons del
# mismo patrón). Archivo protegido (IAM en infrastructure/); se declara en el PR.
#
# La SA ya existe fuera de Terraform (llave en el entorno Cursor Cloud). No
# gestionamos su lifecycle aquí — solo bindings. Ya tiene roles/viewer +
# lecturas auxiliares; NO puede impersonar github-deployer@.
#
# Quitado el 2026-12-13 (spec .specs/despliegue-endurecido, permiso del PO en
# el chat): roles/storage.objectUser sobre el bucket del state de prod, y el
# bloque «update acotado a booster-ai-api» (roles/run.developer sobre el api +
# actAs sobre cloud_run_runtime). Servían para que Cursor corriera
# `terraform apply`, que el contrato vigente prohíbe a todo agente en prod
# (CLAUDE.md §5, AGENTS.md), y dejaban a la llave leer los secretos del state
# y publicar revisiones del api sin el gate de `production`.
#
# Queda:
#   (b) custom role cursorAgentSchedulerWriter → create/delete/get/list/update
#       + fullView (refresh) + locations.get/list. Sin jobs.run / jobs.enable /
#       jobs.pause: Terraform no los necesita para google_cloud_scheduler_job.
#   (c) roles/iam.serviceAccountUser SOLO sobre internal_cron_invoker → actAs
#       para el OIDC del http_target (requerido al create/update del job).
# Lecturas de Cloud Run URL / SA email: cubiertas por roles/viewer existente.
# NO se otorga redis.instances.getAuthString a cursor-agent@ (queda en
# terraform-drift@).
# Sin acceso al state, (b) y (c) ya no sirven para `terraform apply`; siguen
# permitiendo crear o cambiar jobs de Scheduler con gcloud. Quitarlos, o
# revocar la llave de la SA (ADR-086 §1 admite una sola llave en el proyecto,
# la de claude-cloud-readonly), queda como decisión del PO (spec §6).
#
# Riesgo residual (aceptado, inherente a writer a nivel proyecto):
#   El custom role es project-level → create/update/delete de CUALQUIER job
#   del proyecto. Con actAs sobre internal_cron_invoker, un create/update
#   malicioso podría apuntar http_target.uri a un destino arbitrario y obtener
#   Bearer OIDC de cron. GCP no ofrece conditional IAM por job name sin org
#   policy / resource hierarchy; no inventamos condiciones no soportadas.
#   Mitigación: sin jobs.run/enable/pause no se pueden disparar ni reactivar
#   crons existentes sin un update del job; actAs se mantiene porque el
#   provider exige serviceAccountUser al create del http_target OIDC.

# Solo en prod (ADR-083): la SA se creó a mano en booster-ai-494222 y no existe
# en el proyecto gemelo de staging. GCP rechaza un binding a una SA inexistente,
# así que sin esta condición el apply de staging fallaría. En prod no cambia
# nada: los bloques `moved` de abajo llevan cada recurso a su índice [0].
locals {
  cursor_agent_member  = "serviceAccount:cursor-agent@${google_project.booster_ai.project_id}.iam.gserviceaccount.com"
  cursor_agent_enabled = var.environment == "prod"
}

resource "google_project_iam_custom_role" "cursor_agent_scheduler_writer" {
  role_id     = "cursorAgentSchedulerWriter"
  title       = "Cursor Agent — Cloud Scheduler writer"
  description = "Mínimo para terraform create/update/delete de google_cloud_scheduler_job (sin run/enable/pause). Autorizado PO 2026-11-15."
  project     = google_project.booster_ai.project_id
  permissions = [
    "cloudscheduler.jobs.create",
    "cloudscheduler.jobs.delete",
    "cloudscheduler.jobs.fullView",
    "cloudscheduler.jobs.get",
    "cloudscheduler.jobs.list",
    "cloudscheduler.jobs.update",
    "cloudscheduler.locations.get",
    "cloudscheduler.locations.list",
  ]
  stage = "GA"
}

resource "google_project_iam_member" "cursor_agent_scheduler_writer" {
  count = local.cursor_agent_enabled ? 1 : 0

  project = google_project.booster_ai.project_id
  role    = google_project_iam_custom_role.cursor_agent_scheduler_writer.id
  member  = local.cursor_agent_member
}

moved {
  from = google_project_iam_member.cursor_agent_scheduler_writer
  to   = google_project_iam_member.cursor_agent_scheduler_writer[0]
}

# actAs sobre internal_cron_invoker: necesario para que Terraform cree/actualice
# google_cloud_scheduler_job con http_target.oidc_token.service_account_email.
# Sin este binding, el create falla con PERMISSION_DENIED actAs. Riesgo residual
# documentado arriba (project-level scheduler writer + OIDC de cron).
resource "google_service_account_iam_member" "cursor_agent_act_as_cron_invoker" {
  count = local.cursor_agent_enabled ? 1 : 0

  service_account_id = google_service_account.internal_cron_invoker.name
  role               = "roles/iam.serviceAccountUser"
  member             = local.cursor_agent_member
}

moved {
  from = google_service_account_iam_member.cursor_agent_act_as_cron_invoker
  to   = google_service_account_iam_member.cursor_agent_act_as_cron_invoker[0]
}
