# -----------------------------------------------------------------------------
# Usuario de solo lectura en Cloud SQL para agentes (scripts/db/agent-query.sh -r)
# -----------------------------------------------------------------------------
# Los agentes consultaban prod como booster_app (DML y DDL completos) con el
# secreto database-url; el filtro de escrituras del script era solo un aviso.
# Con esta cuenta entran por IAM database auth y Postgres solo les da SELECT
# (scripts/sql/2026-12-11-agente-lectura-grants.sql, corrido una vez por el PO
# después del apply).
#
# Un usuario creado por la API de Cloud SQL con contraseña pertenecería a
# cloudsqlsuperuser (CREATEROLE): podría darse a sí mismo el rol booster_app.
# Un usuario IAM solo pertenece a cloudsqliamuser (CONNECT).
#
# Solo prod: agent-query.sh consulta prod.

locals {
  db_agente_lectura_activo = var.environment == "prod"
}

resource "google_service_account" "agente_lectura_db" {
  count = local.db_agente_lectura_activo ? 1 : 0

  account_id   = "agente-lectura-db"
  display_name = "Agentes: lectura de Cloud SQL"
  description  = "Solo SELECT en Postgres prod para scripts/db/agent-query.sh -r. Sin llave."
  project      = google_project.booster_ai.project_id
  depends_on   = [google_project_service.apis]
}

# cloudsql.instances.login: entrar a la base con IAM database auth.
resource "google_project_iam_member" "agente_lectura_db_instance_user" {
  count = local.db_agente_lectura_activo ? 1 : 0

  project = google_project.booster_ai.project_id
  role    = "roles/cloudsql.instanceUser"
  member  = "serviceAccount:${google_service_account.agente_lectura_db[0].email}"
}

# Los operadores la impersonan con su ADC para obtener el token de entrada.
resource "google_service_account_iam_member" "agente_lectura_db_token_creator" {
  for_each = local.db_agente_lectura_activo ? toset(local.db_iam_operators) : toset([])

  service_account_id = google_service_account.agente_lectura_db[0].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "user:${each.value}"
}

# El usuario Postgres de una cuenta de servicio es su email sin
# ".gserviceaccount.com" (requisito de Cloud SQL).
resource "google_sql_user" "agente_lectura_db" {
  count = local.db_agente_lectura_activo ? 1 : 0

  name     = trimsuffix(google_service_account.agente_lectura_db[0].email, ".gserviceaccount.com")
  type     = "CLOUD_IAM_SERVICE_ACCOUNT"
  instance = google_sql_database_instance.main.name
  project  = google_project.booster_ai.project_id
}
