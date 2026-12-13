# Spec: despliegue-endurecido

- **Autor**: agente (Claude), por encargo del PO
- **Fecha**: 2026-12-13
- **Estado**: pedida por el PO en el chat del proyecto («Ver cómo proteger lo señalado del Despliegue»; «Tienes mi autorización para realizar lo que sea necesario hasta su total despliegue en producción»). Ese permiso cubre los archivos protegidos que toca esta spec (IAM en `infrastructure/`).

## 1. Problema

La cadena de despliegue a GCP tiene cuatro aberturas, verificadas en `main` (`acea5057`):

- **A. WIF filtra solo por repositorio.** El provider `github` (`infrastructure/iam.tf`) acepta cualquier token con `assertion.repository == boosterchile/booster-ai`, y los bindings `wif_to_deployer` y `wif_to_drift` dan `roles/iam.workloadIdentityUser` a `principalSet …/attribute.repository/<repo>`. Cualquier workflow con `id-token: write`, desde cualquier rama, puede impersonar `github-deployer` (que tiene `run.admin`, `storage.objectAdmin` en el proyecto y actAs sobre el runtime) sin pasar por el gate humano del Environment `production`. Lo mismo vale para `terraform-drift`, que lee el state de prod.
- **B. Deployer con más de lo que usa.** `github-deployer` tiene `roles/storage.objectAdmin` en todo el proyecto (lectura y escritura de todos los objetos de todos los buckets, incluido el de documentos) y `roles/run.admin` (puede cambiar la IAM de cualquier servicio de Cloud Run, p. ej. abrirlo a `allUsers`). Además, el state de prod guarda en texto plano la contraseña de Postgres de `booster_app` (`random_password.pg_app_password`, `google_sql_user.app.password`, `google_secret_manager_secret_version.database_url.secret_data`).
- **C. `cursor-agent@`** (llave de SA creada fuera de Terraform) escribe el bucket del state de prod (`roles/storage.objectUser`), puede publicar revisiones de `booster-ai-api` (`roles/run.developer` sobre el servicio) y actuar como el runtime (`iam.serviceAccountUser` sobre `booster-cloudrun-sa`). Con eso se salta el gate de `production` para el api. Esos permisos se dieron en noviembre para que Cursor corriera `terraform apply`; el contrato vigente (`CLAUDE.md` §5, reescrito el 2026-12-11) prohíbe a todo agente `terraform apply` en prod.
- **D. Canary promueve «latest».** `deploy-api` (`cloudbuild.production.yaml`) promueve con `update-traffic --to-latest`, que no es necesariamente la revisión que `canary-verify` midió (una revisión creada por un `terraform apply` en la ventana se llevaría el 100 %).

## 2. Usos legítimos de WIF (inventario de `.github/workflows/`)

| Workflow | Evento | Rama (`ref`) | Environment | Provider / SA |
|---|---|---|---|---|
| `release.yml` | `workflow_dispatch` (se corre con `--ref main`) | `refs/heads/main` | `production` | `WIF_PROVIDER` / `github-deployer` (prod) |
| `release-on-request.yml` | `push` a `main` (solicitud) o `workflow_dispatch` | `refs/heads/main` | `production` | `WIF_PROVIDER` / `github-deployer` (prod) |
| `release-staging.yml` | `push` a `main`, `workflow_dispatch` (runbook: `--ref main`) | `refs/heads/main` | `staging` | `STAGING_WIF_PROVIDER` / `github-deployer` (staging) |
| `terraform-drift.yml` | `schedule` y `workflow_dispatch` | `refs/heads/main` | ninguno | `WIF_PROVIDER` / `terraform-drift` (prod) |

`ci.yml`, `security.yml`, `e2e-pr.yml` y `e2e-staging.yml` no piden `id-token: write` (e2e-staging corre en `pull_request` pero no usa GCP). Ningún uso legítimo corre fuera de `main`.

## 3. Regla

1. **Provider**: `attribute_condition` exige repositorio y `ref == "refs/heads/main"` (y `repository_id` si `var.github_repository_id` no está vacío). Se mapean `attribute.environment` (o `none` si el job no tiene Environment), `attribute.workflow` (`job_workflow_ref`) y `attribute.repository_id`.
2. **Deployer**: `workloadIdentityUser` solo para `attribute.environment/<env de GitHub>` (`production` en prod, `staging` en staging). Con la condición del provider, eso es repo + `main` + Environment con gate.
3. **Drift**: `workloadIdentityUser` solo para `attribute.workflow/<repo>/.github/workflows/terraform-drift.yml@refs/heads/main`.
4. **Deployer, roles**: `run.admin` pasa a `run.developer` (el pipeline solo hace `services update`, `update-traffic`, `describe`; ninguna operación de IAM de Cloud Run). `storage.objectAdmin` deja el proyecto. Sobre `<proyecto>_cloudbuild` (`cloudbuild.tf`), el bucket donde `gcloud builds submit` deja la fuente, el deployer ya tenía `storage.legacyBucketWriter` (subir) y suma `storage.objectViewer` (Cloud Build, corriendo como `github-deployer`, lee el tarball). El pipeline no escribe otros buckets (`logging: CLOUD_LOGGING_ONLY`; sourcemaps van a Sentry). `release.yml` y `release-on-request.yml` pasan `--gcs-source-staging-dir` explícito, como ya hace `release-staging.yml`: con el bucket por defecto `gcloud` además pide `storage.buckets.list` en el proyecto.
5. **Contraseña fuera del state**: `google_sql_user.app.password_wo` y `google_secret_manager_secret_version.database_url.secret_data_wo` desde un `ephemeral "random_password"`, con `var.pg_app_password_version` como disparador de rotación. Exige Terraform ≥ 1.11, `hashicorp/google` ≥ 6.50 y `hashicorp/random` ≥ 3.7. El primer apply rota la contraseña (el state viejo y sus versiones archivadas la contienen).
6. **cursor-agent**: se quitan `cursor_agent_tfstate`, `cursor_agent_api_developer` y `cursor_agent_act_as_cloud_run_runtime`. `allow_sa_keys` no cambia: `iam.disableServiceAccountKeyCreation` es booleana y se evalúa por proyecto (ADR-086 §2), no se puede acotar a una cuenta.
7. **Canary**: `deploy-canary` deja la revisión creada en `/workspace/canary-revision`. `deploy-api` llama a `scripts/deploy/promote_canary_revision.sh`, que exige que el tag `canary-signup-<sha>` apunte a esa revisión, la enruta con `--to-revisions=<rev>=100` y comprueba que sirve el 100 %.
8. **Grants manuales**: en prod `github-deployer` tiene además `roles/storage.admin` y `roles/serviceusage.serviceUsageAdmin` puestos a mano, fuera de Terraform (`.specs/staging-preparacion-defectos/spec.md`). Sin quitarlos, B no se cumple. El PO los quita después del apply (runbook), con la vuelta atrás escrita.

## 4. Criterios de aceptación

| # | Dado / Cuando / Entonces | Comprobación |
|---|---|---|
| 1 | Dado el código, cuando se formatea y valida, entonces no hay errores | `terraform fmt -check -recursive infrastructure/` y `terraform init -backend=false && terraform validate` en `infrastructure/` |
| 2 | Dado el pipeline, cuando el tag del canary no apunta a la revisión creada, falta el archivo o el servicio no sirve el 100 % a esa revisión, entonces `deploy-api` falla sin promover | `python3 -m unittest discover -s scripts/deploy -p '*_test.py'` (`promote_canary_revision_test.py`) |
| 3 | Dado el pipeline, cuando todo cuadra, entonces se llama `update-traffic --to-revisions=<rev>=100` y nunca `--to-latest` | mismo test + `deploy-api` en el YAML sin `--to-latest` |
| 4 | Dado el apply en staging, cuando corre el siguiente `release-staging` en `main`, entonces autentica, sube la fuente y despliega | run verde de `release-staging.yml` (pasos «Authenticate» y «Trigger Cloud Build») |
| 5 | Dado el apply en prod, cuando corre `terraform-drift.yml` en `main`, entonces autentica; desde otra rama, falla en «Auth a GCP» | `gh workflow run terraform-drift.yml --ref main` y `--ref <rama>` |
| 6 | Dado el apply en prod, cuando corre el siguiente release a prod, entonces autentica, despliega y promueve la revisión verificada | log de `deploy-api`: `promote: booster-ai-api sirve 100% <rev>` |
| 7 | Dado el apply, cuando se inspecciona el state, entonces no hay `random_password.pg_app_password` y `password` / `secret_data` son nulos | `terraform state pull \| jq` (runbook, solo imprime `true`/`false`) |
| 8 | Dado el apply y el rollout, cuando se consulta el api, entonces `/ready` responde 200 y no hay `password authentication failed` en los logs | runbook §6 |
| 9 | Dado el apply en prod, entonces `cursor-agent@` no aparece en la IAM del bucket de state ni de `booster-ai-api`, ni en la del runtime | `gcloud … get-iam-policy` (runbook §7) |
| 10 | Dado el apply en prod y los grants manuales quitados, cuando se listan los roles de proyecto de `github-deployer`, entonces no aparecen `run.admin`, `storage.objectAdmin`, `storage.admin` ni `serviceusage.serviceUsageAdmin`, y el siguiente release sigue verde | `gcloud projects get-iam-policy` (runbook §8 y §2) |

Los criterios 4 a 10 se verifican cuando el PO aplique; el agente no tiene credenciales de GCP ni puede aplicar en prod.

## 5. Archivos

- `infrastructure/iam.tf`, `infrastructure/cloudbuild.tf`, `infrastructure/variables.tf`, `infrastructure/data.tf`, `infrastructure/versions.tf`.
- `.github/workflows/release.yml` y `.github/workflows/release-on-request.yml` (solo `--gcs-source-staging-dir`).
- `docs/qa/signup-canary-rollback.md` (fila de `deploy-api`).
- Solo comentarios: `.github/workflows/terraform-drift.yml`, `infrastructure/compute.tf` (bloque de `service_api`, no el de MFA), `infrastructure/modules/cloud-run-service/{main,variables}.tf`, `cloudbuild.merge-job.yaml`.
- `cloudbuild.production.yaml` (`deploy-canary`, `deploy-api`, comentarios).
- `scripts/deploy/promote_canary_revision.sh` y su test.
- `docs/runbooks/despliegue-endurecido.md` (lista de verificación, ADR-076).
- `.specs/despliegue-endurecido/` (esta spec y `estado.md`).

## 6. Fuera de alcance

- `release-staging.yml`, tfvars de staging (frente costos), `identity-platform.tf` y MFA (frente MFA), `apps/web` y huella.
- La llave de `cursor-agent@` (ADR-086 §1 dice que cualquier llave distinta de la de `claude-cloud-readonly` lo viola), su rol `cursorAgentSchedulerWriter` y su actAs sobre `internal_cron_invoker`: quedan como decisión del PO.
- Otros secretos que el state sigue guardando (auth de Redis, `pin_rate_limit_hmac_pepper`).
- Quitar los grants manuales del deployer: no viven en Terraform; los quita el PO (runbook).

## 7. Verificación en staging

El PO aplica primero en staging ([runbook](../../docs/runbooks/despliegue-endurecido.md) §2–§6 y §9) y deja registrada la salida del `plan`. El siguiente push a `main` debe dejar `release-staging.yml` en verde (criterio 4); recién entonces se aplica en prod.
