# -----------------------------------------------------------------------------
# .specs/desviacion-combustible-confiable (plan, entrega 3a) — análisis de
# combustible por camión. Declara solo un job de Scheduler, sin IAM: reutiliza
# el SA `internal_cron_invoker` (scheduling.tf), igual que el resto de
# /admin/jobs/*. Va en su propio archivo porque scheduling.tf declara IAM y
# service accounts (archivo protegido por CLAUDE.md). El `terraform apply` en
# producción lo hace el PO.
# -----------------------------------------------------------------------------

# Cada hora el api recorre los camiones con equipo Teltonika y fuente CAN
# configurada, uno a la vez, lee sus últimos 30 días a un punto por minuto,
# corre el método (packages/fuel-deviation) y guarda el resultado en
# `analisis_combustible`. Booster Fleet y el panel leen lo guardado.
# Idempotente: cada corrida reemplaza el análisis de cada camión. El plazo
# es el mismo de una petición al api (300 s, módulo cloud-run-service).
resource "google_cloud_scheduler_job" "analisis_combustible" {
  name        = "analisis-combustible"
  description = "Cada hora: análisis de combustible de 30 días por camión (.specs/desviacion-combustible-confiable)."
  project     = google_project.booster_ai.project_id

  region           = "southamerica-east1"
  schedule         = "7 * * * *"
  time_zone        = "America/Santiago"
  attempt_deadline = "300s"

  retry_config {
    retry_count          = 1
    min_backoff_duration = "60s"
    max_backoff_duration = "120s"
    max_doublings        = 1
  }

  depends_on = [google_project_service.apis, module.service_api]

  http_target {
    http_method = "POST"
    uri         = "${local.cloud_run_api_url}/admin/jobs/analizar-combustible"
    body        = base64encode("{}")
    headers = {
      "Content-Type" = "application/json"
    }

    oidc_token {
      service_account_email = google_service_account.internal_cron_invoker.email
      audience              = local.cloud_run_api_url
    }
  }
}
