# -----------------------------------------------------------------------------
# CI — consultas de BigQuery en seco (job `bigquery-en-seco` de ci.yml)
# -----------------------------------------------------------------------------
# El job corre cada consulta del api con dryRun: BigQuery valida sintaxis,
# tablas, columnas y permisos sin leer filas ni cobrar. Necesita:
#   - bigquery.jobUser en el proyecto: crear el job (aunque sea dryRun).
#   - dataViewer en los dos datasets que consulta el api: un dryRun pide el
#     mismo permiso de lectura que la consulta real. Con este rol la cuenta
#     también PODRÍA leer filas de esos datasets; ningún paso del job lo hace.
#
# GitHub Actions del repo impersona la cuenta por WIF (mismo principalSet que
# el deployer y el drift, restringido al repo por attribute_condition del
# provider). Tras el apply, crear la variable del repo
# WIF_SERVICE_ACCOUNT_BIGQUERY_EN_SECO con el email; sin ella el job se salta.
#
# Solo prod: el job valida contra los datasets de prod, y el billing export de
# staging puede no existir (el binding fallaría en su apply).

# var.billing_export_table = "proyecto.dataset.tabla" (no gestionado en Terraform).
locals {
  ci_bigquery_en_seco_activo = var.environment == "prod"
  billing_export_partes      = split(".", var.billing_export_table)
}

resource "google_service_account" "ci_bigquery_en_seco" {
  count = local.ci_bigquery_en_seco_activo ? 1 : 0

  account_id   = "ci-bigquery-en-seco"
  display_name = "CI: consultas de BigQuery en seco"
  description  = "Valida en CI las consultas del api con dryRun. Sin escritura."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

resource "google_project_iam_member" "ci_bigquery_en_seco_job_user" {
  count = local.ci_bigquery_en_seco_activo ? 1 : 0

  project = google_project.booster_ai.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${google_service_account.ci_bigquery_en_seco[0].email}"
}

resource "google_bigquery_dataset_iam_member" "ci_bigquery_en_seco_billing" {
  count = local.ci_bigquery_en_seco_activo ? 1 : 0

  project    = local.billing_export_partes[0]
  dataset_id = local.billing_export_partes[1]
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.ci_bigquery_en_seco[0].email}"
}

resource "google_bigquery_dataset_iam_member" "ci_bigquery_en_seco_observatory" {
  count = local.ci_bigquery_en_seco_activo ? 1 : 0

  project    = google_project.booster_ai.project_id
  dataset_id = google_bigquery_dataset.observatory.dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.ci_bigquery_en_seco[0].email}"
}

resource "google_service_account_iam_member" "wif_to_ci_bigquery_en_seco" {
  count = local.ci_bigquery_en_seco_activo ? 1 : 0

  service_account_id = google_service_account.ci_bigquery_en_seco[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

output "ci_bigquery_en_seco_sa_email" {
  description = "Valor de la variable del repo WIF_SERVICE_ACCOUNT_BIGQUERY_EN_SECO."
  value       = one(google_service_account.ci_bigquery_en_seco[*].email)
}
