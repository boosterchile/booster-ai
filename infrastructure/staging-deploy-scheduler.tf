# -----------------------------------------------------------------------------
# .specs/staging-deploy-scheduler — el deploy nocturno de staging lo lanza
# Cloud Scheduler.
#
# GitHub lanza los `schedule` de este repo con horas de atraso (spec §Problema).
# Cada noche, a la hora de ADR-099, Scheduler crea una ejecución de un Cloud
# Workflow; el Workflow lee de Secret Manager un token de GitHub y pide el
# workflow_dispatch de «Deploy staging» sobre main, sin `forzar`. El cron de
# release-staging.yml se queda como respaldo.
#
# Solo en staging (ADR-083: un módulo, dos proyectos): en prod todo `count` es 0.
#
# Archivo protegido (CLAUDE.md §10): declara una service account e IAM. Permiso
# del PO en el chat del 2026-12-16. El `terraform apply` lo corre el PO.
#
# El token lo crea y lo carga el PO (docs/runbooks/staging.md §3): Terraform
# crea el secreto con un placeholder y no vuelve a tocar su valor.
# -----------------------------------------------------------------------------

locals {
  lanzar_deploy_staging_activo = var.environment == "staging"
  # Cloud Scheduler no existe en southamerica-west1: los demás jobs del módulo
  # también viven en southamerica-east1. El Workflow va en la misma región.
  lanzar_deploy_staging_region = "southamerica-east1"
  # El mismo archivo que busca scripts/deploy/decidir_deploy_staging.py
  # (ARCHIVO_WORKFLOW); lo comprueba scripts/deploy/lanzar_deploy_staging_test.py.
  lanzar_deploy_staging_archivo_workflow = "release-staging.yml"
}

# APIs que solo usa este disparador. No van en local.required_apis (project.tf)
# porque esa lista también se aplica a prod.
resource "google_project_service" "lanzar_deploy_staging" {
  for_each = local.lanzar_deploy_staging_activo ? toset([
    "workflows.googleapis.com",
    "workflowexecutions.googleapis.com",
  ]) : toset([])

  project = google_project.booster_ai.project_id
  service = each.value

  disable_on_destroy         = false
  disable_dependent_services = false
}

# Con esta cuenta Scheduler crea la ejecución y corre el Workflow.
resource "google_service_account" "staging_deploy_trigger" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  account_id   = "staging-deploy-trigger"
  display_name = "Lanza «Deploy staging» cada noche"
  description  = "Cloud Scheduler y el Workflow lanzar-deploy-staging: lee el token de GitHub y pide el workflow_dispatch. Spec staging-deploy-scheduler."
  project      = google_project.booster_ai.project_id
}

resource "google_secret_manager_secret" "github_actions_dispatch_token" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  secret_id = "github-actions-dispatch-token"
  project   = google_project.booster_ai.project_id

  replication {
    auto {}
  }

  labels = {
    managed_by = "terraform"
    env        = var.environment
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "github_actions_dispatch_token_placeholder" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  secret      = google_secret_manager_secret.github_actions_dispatch_token[0].id
  secret_data = "ROTATE_ME_GITHUB_ACTIONS_DISPATCH_TOKEN_PLACEHOLDER"

  lifecycle {
    # El token real lo carga el PO; Terraform no debe sobrescribirlo.
    ignore_changes = [secret_data, enabled]
  }
}

# Lectura solo de este secreto, no de los del proyecto.
resource "google_secret_manager_secret_iam_member" "staging_deploy_trigger_lee_token" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  project   = google_project.booster_ai.project_id
  secret_id = google_secret_manager_secret.github_actions_dispatch_token[0].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.staging_deploy_trigger[0].email}"
}

# Crear ejecuciones: lo hace Scheduler con el token de esta cuenta. A nivel
# proyecto: en staging no hay otro Workflow. Sin logging.logWriter: el Workflow
# no registra llamadas ni escribe logs propios.
resource "google_project_iam_member" "staging_deploy_trigger" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  project = google_project.booster_ai.project_id
  role    = "roles/workflows.invoker"
  member  = "serviceAccount:${google_service_account.staging_deploy_trigger[0].email}"
}

resource "google_workflows_workflow" "lanzar_deploy_staging" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  name        = "lanzar-deploy-staging"
  description = "Pide a GitHub el workflow_dispatch de «Deploy staging» sobre main (spec staging-deploy-scheduler)."
  project     = google_project.booster_ai.project_id
  region      = local.lanzar_deploy_staging_region

  service_account = google_service_account.staging_deploy_trigger[0].id

  # Sin registro de llamadas (no se fija call_log_level): la llamada a GitHub
  # lleva el token en una cabecera.
  deletion_protection = false

  user_env_vars = {
    SECRETO_TOKEN    = google_secret_manager_secret.github_actions_dispatch_token[0].secret_id
    REPOSITORIO      = var.github_repository
    ARCHIVO_WORKFLOW = local.lanzar_deploy_staging_archivo_workflow
  }

  # file() y no templatefile(): la sintaxis `${...}` es del Workflow.
  source_contents = file("${path.module}/workflows/lanzar-deploy-staging.yaml")

  depends_on = [
    google_project_service.lanzar_deploy_staging,
    google_secret_manager_secret_iam_member.staging_deploy_trigger_lee_token,
  ]
}

resource "google_cloud_scheduler_job" "lanzar_deploy_staging" {
  count = local.lanzar_deploy_staging_activo ? 1 : 0

  name        = "lanzar-deploy-staging"
  description = "Cada noche: lanza «Deploy staging» en GitHub (spec staging-deploy-scheduler, ADR-099)."
  project     = google_project.booster_ai.project_id
  region      = local.lanzar_deploy_staging_region

  # La hora de ADR-099, en UTC: la misma del cron de release-staging.yml, que
  # queda de respaldo. 03:30 en Chile en verano, 02:30 en invierno.
  schedule         = "30 6 * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "60s"

  retry_config {
    retry_count          = 2
    min_backoff_duration = "60s"
    max_backoff_duration = "300s"
    max_doublings        = 2
  }

  http_target {
    http_method = "POST"
    uri         = "https://workflowexecutions.googleapis.com/v1/${google_workflows_workflow.lanzar_deploy_staging[0].id}/executions"
    body        = base64encode("{}")
    headers = {
      "Content-Type" = "application/json"
    }

    oauth_token {
      service_account_email = google_service_account.staging_deploy_trigger[0].email
    }
  }

  depends_on = [
    google_project_service.apis,
    google_project_iam_member.staging_deploy_trigger,
  ]
}
