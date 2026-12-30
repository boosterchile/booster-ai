# =============================================================================
# RETIRO DE STAGING (dic 2026) — bucket de state de staging
# =============================================================================
# El bucket `booster-ai-tfstate-stg-494222` lo creaba el apply de prod
# (antes en tfstate-staging.tf). Staging se retiró
# (docs/retiro-staging-2026-12.md): Terraform deja de gestionarlo SIN
# destruirlo. El bucket se borra a mano después del apply de prod, con
# gcloud, una vez eliminado el proyecto de staging.
removed {
  from = google_storage_bucket.tfstate_staging

  lifecycle {
    destroy = false
  }
}
