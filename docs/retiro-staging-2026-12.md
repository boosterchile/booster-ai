# Retiro de staging (dic 2026)

**Estado:** aprobado por el PO para ejecución tras el merge de `chore/remove-staging`.
**Reemplaza:** el entorno gemelo de [ADR-083](adr/083-staging-gemelo-y-extraccion-con-shadow.md) y el gate de staging de ADR-099.

## Por qué

El proyecto `booster-ai-stg-494222` (Cloud SQL, Redis, GKE, ocho servicios de Cloud Run, LB y DNS) cuesta del orden de **CLP 330.000–475.000 al mes** y hoy no compensa ese gasto. Prod sigue protegida por el canary de 1800 s (ADR-052), `canary-verify` y el gate humano del Environment `production` (ADR-076).

## Qué cambia en el repo

- `release-on-request.yml`: se quita el job `verificar-staging`; `deploy-production` depende solo de `validar-solicitud`.
- Se borran `release-staging.yml` y `e2e-staging.yml` (deploy nocturno a staging y su E2E).
- Terraform de prod: se quita la delegación NS de `staging.boosterchile.com` (`google_dns_record_set.staging_delegation` y `var.staging_nameservers`), y `terraform-drift.yml` deja de pasar `TF_VAR_staging_nameservers`.
- El bucket `booster-ai-tfstate-stg-494222` sale de Terraform con un bloque `removed` (`destroy = false`): el apply **no** lo borra.
- Se borran el Terraform que solo aplicaba a staging (`staging-deploy-scheduler.tf`, `workflows/lanzar-deploy-staging.yaml`, `environments/staging/`) y los scripts/tests que leían esos archivos (`decidir_deploy_staging*.py`, `lanzar_deploy_staging_test.py`).

## Pasos manuales después del merge (PO)

El orden importa: **primero se quita la delegación DNS y después se borra el proyecto**. Al revés, `staging.boosterchile.com` quedaría delegado a nameservers de una zona que ya no existe (riesgo de *subdomain takeover*).

1. **Terraform de prod.** Si el `infrastructure/terraform.tfvars` local tiene `staging_nameservers = [...]`, borrar esa línea. Luego:
   ```bash
   cd infrastructure
   terraform init
   terraform plan -out=retiro-staging.plan
   ```
   El plan debe mostrar solo: **destroy** de `google_dns_record_set.staging_delegation[0]` y el aviso de que `google_storage_bucket.tfstate_staging[0]` deja de gestionarse (sin destroy). Cualquier otro cambio: detenerse. Si está bien, `terraform apply retiro-staging.plan`.
   Comprobar: `dig NS staging.boosterchile.com` ya no devuelve `ns-cloud-d*.googledomains.com`.
2. **Borrar el proyecto de staging.**
   ```bash
   gcloud projects delete booster-ai-stg-494222
   ```
   Queda 30 días en estado *pending deletion* (se puede revertir con `gcloud projects undelete`). Cloud SQL tiene `deletion_protection`, pero borrar el proyecto lo elimina igual: si hace falta algún dato de staging, exportarlo antes.
3. **Borrar el bucket del state de staging** (vive en el proyecto de prod):
   ```bash
   gcloud storage rm --recursive gs://booster-ai-tfstate-stg-494222
   ```
   (tiene versionado: `--recursive` borra también las versiones archivadas).
4. **Limpieza en GitHub** (opcional, no rompe nada si queda): borrar el Environment `staging` y las variables/secretos `STAGING_*` (`STAGING_PROJECT_ID`, `STAGING_API_URL`, `STAGING_URL`, `STAGING_WIF_*`, `STAGING_VITE_*`, `STAGING_E2E_*`) y el token de GitHub que usaba el Cloud Scheduler `lanzar-deploy-staging`.
5. **Otros servicios** (opcional): app «Booster PWA (staging)» y su API key de Maps (se van con el proyecto), dominio `staging.boosterchile.com` en Resend, entorno `staging` en Sentry.

## Lo que queda sin staging

- No hay E2E automático contra un entorno desplegado antes de prod. `e2e-pr.yml` (local, en cada PR) sigue corriendo.
- Los runbooks que apuntan a staging (`docs/runbooks/staging.md`, rollback drill, shadow de matching/notification) quedan como históricos.
