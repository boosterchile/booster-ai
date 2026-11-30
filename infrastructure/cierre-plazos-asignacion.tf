# -----------------------------------------------------------------------------
# .specs/asignacion-el-generador-elige (frente 1; §9, decisión 10) — cierre de
# las cargas que nadie tomó. Declara solo un job de Scheduler, sin IAM:
# reutiliza el SA `internal_cron_invoker` (scheduling.tf), igual que el resto
# de /admin/jobs/*. Va en su propio archivo porque scheduling.tf declara IAM y
# service accounts (archivo protegido por CLAUDE.md). El `terraform apply` en
# producción lo hace el PO.
# -----------------------------------------------------------------------------

# Cada 5 minutos el api pasa a `expirado` las cargas en `ofertas_enviadas`
# cuya ventana de retiro terminó sin transportista, con sus ofertas pendientes.
# Idempotente: una corrida sin cargas vencidas no escribe nada. Mientras el
# job no exista, esas cargas quedan en `ofertas_enviadas`, como hasta hoy.
resource "google_cloud_scheduler_job" "cierre_plazos_asignacion" {
  name        = "cierre-plazos-asignacion"
  description = "Cada 5 min: cargas sin transportista al terminar su ventana de retiro pasan a expirado (.specs/asignacion-el-generador-elige)."
  project     = google_project.booster_ai.project_id

  region           = "southamerica-east1"
  schedule         = "*/5 * * * *"
  time_zone        = "America/Santiago"
  attempt_deadline = "120s"

  retry_config {
    retry_count          = 1
    min_backoff_duration = "30s"
    max_backoff_duration = "60s"
    max_doublings        = 1
  }

  depends_on = [google_project_service.apis, module.service_api]

  http_target {
    http_method = "POST"
    uri         = "${local.cloud_run_api_url}/admin/jobs/cerrar-plazos-asignacion"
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
