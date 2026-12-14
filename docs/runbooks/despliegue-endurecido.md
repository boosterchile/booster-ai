# Runbook — aplicar el endurecimiento del despliegue (WIF, IAM, contraseña de Postgres)

Spec: [`.specs/despliegue-endurecido/spec.md`](../../.specs/despliegue-endurecido/spec.md). Lo corre el PO: el agente no tiene credenciales de GCP y el contrato le prohíbe aplicar en prod.

Lista de verificación según ADR-076: escrita y ensayada en seco (plan) antes de aplicar. Marca cada casilla; si algo no coincide con lo esperado, **para** y no sigas al paso siguiente.

## 0. Qué cambia

| Cambio | Efecto en GCP |
|---|---|
| WIF | El provider `github` solo acepta tokens de `boosterchile/booster-ai` en `refs/heads/main`. `github-deployer` solo lo asumen jobs con Environment `production` (prod) o `staging` (staging). `terraform-drift` solo lo asume `terraform-drift.yml`. |
| Deployer | `run.admin` → `run.developer`. Sale `storage.objectAdmin` del proyecto; entra `storage.objectViewer` sobre `<proyecto>_cloudbuild`. |
| Contraseña | La de `booster_app` deja el state (`password_wo`, `secret_data_wo`). **El primer apply la rota.** |
| cursor-agent | Pierde el bucket de state, `run.developer` sobre el api y actAs sobre el runtime (solo prod). |
| Canary | `deploy-api` promueve por nombre la revisión que midió `canary-verify`. No necesita apply. |

Orden: merge del PR → staging (§2–§6) → release de staging verde → prod (§2–§9). El merge no rompe nada antes del apply: el pipeline nuevo funciona con los permisos viejos.

## 1. Antes de empezar

- [ ] `terraform version` ≥ 1.11 (los atributos write-only lo exigen). Con una versión menor, `init` falla por `required_version`.
- [ ] Ventana de bajo tráfico y **ningún** build de Cloud Build ni workflow de release corriendo (`gh run list --workflow=release.yml --limit=3`, ídem `release-on-request.yml` y `release-staging.yml`).
- [ ] Checkout de `main` con el PR ya mergeado.
- [ ] Opcional: fijar el ID numérico del repo en `var.github_repository_id` (ver §10). Sin él, la condición exige repo y rama, pero no el ID.

Variables usadas abajo:

```bash
R=southamerica-west1
P=booster-ai-494222          # prod; en staging: P=booster-ai-stg-494222
DEPLOYER=github-deployer@$P.iam.gserviceaccount.com
```

## 2. Foto previa (solo lectura)

```bash
# Roles de proyecto del deployer. Guarda la salida: es la referencia de la vuelta atrás.
gcloud projects get-iam-policy $P --flatten='bindings[].members' \
  --filter="bindings.members:serviceAccount:$DEPLOYER" --format='value(bindings.role)' | sort \
  | tee /tmp/deployer-roles-antes-$P.txt
# Condición y mapping actuales del provider.
gcloud iam workload-identity-pools providers describe github --location=global \
  --workload-identity-pool=github-actions --project=$P \
  --format='yaml(attributeCondition,attributeMapping)' | tee /tmp/wif-antes-$P.yaml
```

- [ ] En prod, la lista incluye `roles/storage.admin` y `roles/serviceusage.serviceUsageAdmin` puestos a mano (fuera de Terraform). Se quitan en §8, no antes.
- [ ] Anota cualquier otro rol que no esté en `local.github_deployer_roles` (`infrastructure/iam.tf`).

## 3. Plan

Staging:

```bash
terraform -chdir=infrastructure init -reconfigure -backend-config=environments/staging/backend.hcl
terraform -chdir=infrastructure plan -var-file=environments/staging/terraform.tfvars -out=staging.plan
terraform -chdir=infrastructure show -json staging.plan > /tmp/staging-plan.json
node scripts/repo-checks/check-validated-secret-placeholders.mjs /tmp/staging-plan.json
```

Prod (siempre `init -reconfigure` sin `-backend-config` antes, para volver al state de prod):

```bash
terraform -chdir=infrastructure init -reconfigure
terraform -chdir=infrastructure plan -out=prod.plan
terraform -chdir=infrastructure show -json prod.plan > /tmp/prod-plan.json
node scripts/repo-checks/check-validated-secret-placeholders.mjs /tmp/prod-plan.json
```

Lista de recursos que toca el plan:

```bash
terraform -chdir=infrastructure show -no-color prod.plan | grep -E '^  # '
```

### Lo que el plan DEBE mostrar

- [ ] `google_iam_workload_identity_pool_provider.github` — **update in-place**: `attribute_condition` con `&& assertion.ref == "refs/heads/main"`; `attribute_mapping` suma `attribute.environment`, `attribute.workflow` y `attribute.repository_id`.
- [ ] `google_service_account_iam_member.wif_to_deployer` — **create replacement and then destroy** (`+/-`), member `…/attribute.environment/production` (staging: `…/staging`).
- [ ] `google_service_account_iam_member.wif_to_drift` — `+/-`, member `…/attribute.workflow/boosterchile/booster-ai/.github/workflows/terraform-drift.yml@refs/heads/main`.
- [ ] `google_project_iam_member.github_deployer_bindings["roles/run.admin"]` — destroy; `["roles/run.developer"]` — create; `["roles/storage.objectAdmin"]` — destroy.
- [ ] `google_storage_bucket_iam_member.cloudbuild_source_deployer_reader` — create (`roles/storage.objectViewer` sobre `<proyecto>_cloudbuild`).
- [ ] `random_password.pg_app_password` no aparece: la config la conserva sin uso hasta el paso final de §6. Si el plan la destruye o dice «Error: Cycle», para.
- [ ] `google_sql_user.app` — **update in-place**: `password` pasa a null, `password_wo` (write-only) y `password_wo_version = 1`.
- [ ] `google_secret_manager_secret_version.database_url` — `+/-` (versión nueva del secret `database-url`, después se destruye la vieja).
- [ ] `module.service_*.terraform_data.wait_for_secret_versions` — update in-place (cambia el id de la versión). No afecta los servicios.
- [ ] Solo prod: destroy de `google_storage_bucket_iam_member.cursor_agent_tfstate[0]`, `google_cloud_run_v2_service_iam_member.cursor_agent_api_developer[0]` y `google_service_account_iam_member.cursor_agent_act_as_cloud_run_runtime[0]`.
- [ ] El preflight de placeholders termina con exit 0.

### Lo que el plan NO debe mostrar (si aparece, para)

- `google_sql_user.app` con destroy o replace; cualquier cambio en `google_sql_database_instance` o `google_sql_database`.
- `google_secret_manager_secret.secrets["database-url"]` (el secret, no la versión) con destroy o replace.
- Replace o destroy de `google_iam_workload_identity_pool.github`, del provider `github` o de cualquier `google_service_account`.
- Replace de cualquier `google_cloud_run_v2_service`.
- `-/+` (destroy antes de create) en `wif_to_deployer` o `wif_to_drift`: dejaría un instante sin binding.
- Cambios en `cursor_agent_scheduler_writer` o `cursor_agent_act_as_cron_invoker` (se mantienen).
- Cualquier otro recurso. Si aparece, compáralo con los PR mergeados de otros frentes (MFA, costos, huella) antes de seguir; no apliques drift ajeno de arrastre.

## 4. Apply

- [ ] Ten abierta la terminal con los comandos de §5 ya pegados: desde que el apply cambia la contraseña hasta que termina el rollout, las conexiones **nuevas** de las instancias viejas fallan. Las ya abiertas siguen funcionando, pero el pool de `apps/api` cierra las ociosas a los 10 s.

```bash
terraform -chdir=infrastructure apply prod.plan      # staging: apply staging.plan
```

## 5. Rollout de la contraseña nueva (inmediatamente después del apply)

Los servicios montan `DATABASE_URL` en versión `latest`, que se resuelve al arrancar cada instancia. Una revisión nueva toma la contraseña nueva. Los servicios están fijados a revisiones con nombre, así que después del update hay que enrutar a la revisión nueva.

```bash
V=1   # valor de pg_app_password_version recién aplicado
roll() {
  local svc=$1 rev ready
  gcloud run services update "$svc" --region=$R --project=$P \
    --update-labels=db-password-version=$V --quiet || return 1
  # La revisión nueva queda sin tráfico (el servicio está fijado a una revisión con nombre)
  # y Cloud Run la retira: no llega a latestReady hasta que recibe tráfico.
  rev=$(gcloud run services describe "$svc" --region=$R --project=$P \
    --format='value(status.latestCreatedRevisionName)')
  gcloud run services update-traffic "$svc" --region=$R --project=$P --to-revisions="$rev=100" --quiet || return 1
  ready=$(gcloud run services describe "$svc" --region=$R --project=$P \
    --format='value(status.latestReadyRevisionName)')
  [ "$ready" = "$rev" ] || { echo "$svc: $rev no quedó lista (lista: $ready)" >&2; return 1; }
}
for s in booster-ai-api booster-ai-matching-engine booster-ai-telemetry-processor \
         booster-ai-sms-fallback-gateway booster-ai-document-service; do
  { roll "$s" > "/tmp/roll-$s.log" 2>&1 && echo "OK $s" || echo "FALLÓ $s (ver /tmp/roll-$s.log)"; } &
done; wait   # deben salir 5 líneas OK
```

Gateway TCP en GKE (secret K8s manual; no se imprime el valor). Si el cluster no existe en el entorno, salta este bloque.

```bash
gcloud container clusters get-credentials booster-ai-telemetry --region=$R --dns-endpoint --project=$P
kubectl -n telemetry patch secret telemetry-gateway-secrets --type=merge \
  --patch-file=<(printf '{"data":{"database-url":"%s"}}' \
    "$(gcloud secrets versions access latest --secret=database-url --project=$P | base64 | tr -d '\n')")
kubectl -n telemetry rollout restart deployment/telemetry-tcp-gateway
kubectl -n telemetry rollout status deployment/telemetry-tcp-gateway --timeout=5m
```

Scripts locales (`scripts/db/connect.sh`, retrospectiva) leen `latest`: no requieren nada.

## 6. Verificación de la base

- [ ] `/ready` del api responde 200 (por el dominio o el URL del servicio).
- [ ] Sin errores de autenticación en los 5 servicios desde el apply:

```bash
gcloud logging read 'resource.type="cloud_run_revision" AND "password authentication failed"' \
  --project=$P --freshness=30m --limit=20 --format='value(timestamp,resource.labels.revision_name)'
```

  Puede haber unos pocos entre el apply y el rollout. Ninguno después de que terminó §5. Si salen de una revisión
  vieja, esa revisión sigue con tráfico: revisa §5. La búsqueda va por texto libre: el error no viene en `textPayload`.
- [ ] El state no guarda la contraseña de la base (solo imprime `true`/`false`). El primero da `false` hasta el paso final de
  esta sección; los otros dos deben dar `true`
  (el proveedor deja `password` como texto vacío, no null; la consulta acepta ambos):

```bash
terraform -chdir=infrastructure state pull | jq '
  ([.resources[] | select(.type=="random_password" and .name=="pg_app_password")] | length == 0),
  ([.resources[] | select(.type=="google_sql_user" and .name=="app") | .instances[].attributes.password | . == null or . == ""] | all),
  ([.resources[] | select(.type=="google_secret_manager_secret_version" and .name=="database_url") | .instances[].attributes.secret_data == null] | all)'
```

- [ ] `terraform plan` (mismo entorno) dice «No changes» para estos recursos.

Las versiones anteriores del state en el bucket (versionado) siguen guardando la contraseña vieja. Ya no sirve: el apply la cambió.

- [ ] Paso final, cuando staging y prod ya aplicaron: un PR borra el bloque `resource "random_password" "pg_app_password"`
  de `infrastructure/data.tf` (la efímera se queda). Su plan en cada entorno muestra solo ese destroy; después, el primer
  `true` de la consulta de arriba. Antes de ese apply el destroy arma un ciclo con `database_url` y el plan falla.

## 7. cursor-agent (solo prod)

```bash
CA=serviceAccount:cursor-agent@$P.iam.gserviceaccount.com
gcloud storage buckets get-iam-policy gs://booster-ai-tfstate-494222 --format=json | grep -c "$CA"     # 0
gcloud run services get-iam-policy booster-ai-api --region=$R --project=$P --format=json | grep -c "$CA"  # 0
gcloud iam service-accounts get-iam-policy booster-cloudrun-sa@$P.iam.gserviceaccount.com --format=json | grep -c "$CA"  # 0
```

Sigue con el rol custom de Cloud Scheduler y el actAs sobre `internal-cron-invoker`, y su llave sigue activa (ADR-086 §1 la prohíbe). Quitarlos es decisión aparte.

## 8. Grants manuales del deployer (solo prod, después de un release verde)

Hazlo **después** de que el primer release a prod tras el apply quede verde (§9, paso 3). Esos dos roles no viven en Terraform; sin quitarlos, el deployer sigue pudiendo leer y escribir todos los buckets.

```bash
gcloud projects remove-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/storage.admin --condition=None
gcloud projects remove-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/serviceusage.serviceUsageAdmin --condition=None
```

- [ ] El release siguiente sigue verde (sube la fuente con `--gcs-source-staging-dir`, que no necesita `storage.buckets.list`).
- [ ] Repite §2 en staging: si el deployer de staging tiene grants manuales, quítalos igual.

## 9. Verificación de WIF

1. [ ] Drift en `main` autentica:
   `gh workflow run terraform-drift.yml --ref main` → el paso «Auth a GCP» pasa (el resultado del plan puede ser diff o no; importa la autenticación).
2. [ ] Drift desde otra rama **falla** en «Auth a GCP» (`gh workflow run terraform-drift.yml --ref fix/despliegue-endurecido` antes de borrar la rama, o cualquier rama que tenga el workflow). El error esperado es `unauthorized_client` / «rejected by the attribute condition».
3. [ ] Staging: el siguiente `release-staging.yml` en `main` queda verde («Authenticate» y «Trigger Cloud Build»).
4. [ ] Prod: el siguiente release (`release.yml` o `release-on-request.yml`) pasa «Authenticate» y en el log de Cloud Build, paso `deploy-api`, aparece `promote: booster-ai-api sirve 100% <revisión> (tag canary-signup-<sha>)`.

## 10. ID numérico del repo (opcional)

```bash
gh api repos/boosterchile/booster-ai --jq .id
```

Pon ese número como default de `github_repository_id` en `infrastructure/variables.tf` (no solo en un tfvars: el drift corre con los defaults), en un PR aparte, y aplica. El plan solo debe mostrar el update del provider.

## 11. Vuelta atrás

**Un deploy o el drift no autentican** (error en «Authenticate» / «Auth a GCP»). Lo más rápido es por `gcloud` y después alinear Terraform:

```bash
NUM=$(gcloud projects describe $P --format='value(projectNumber)')
POOL=projects/$NUM/locations/global/workloadIdentityPools/github-actions
gcloud iam workload-identity-pools providers update-oidc github --location=global \
  --workload-identity-pool=github-actions --project=$P \
  --attribute-condition='assertion.repository == "boosterchile/booster-ai"' \
  --attribute-mapping='google.subject=assertion.sub,attribute.actor=assertion.actor,attribute.repository=assertion.repository,attribute.ref=assertion.ref,attribute.ref_type=assertion.ref_type'
gcloud iam service-accounts add-iam-policy-binding $DEPLOYER --project=$P \
  --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/$POOL/attribute.repository/boosterchile/booster-ai"
gcloud iam service-accounts add-iam-policy-binding terraform-drift@$P.iam.gserviceaccount.com --project=$P \
  --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/$POOL/attribute.repository/boosterchile/booster-ai"
```

Eso deja WIF como antes del apply. Luego revierte el PR (`git revert`) y aplica, o corrige y aplica, para que el state coincida; el drift lo marcará hasta entonces.

**Un deploy autentica pero falla por permisos** (p. ej. `PERMISSION_DENIED` en `gcloud run` o al leer la fuente):

```bash
gcloud projects add-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/run.admin --condition=None
gcloud projects add-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/storage.objectAdmin --condition=None
# Solo si ya hiciste §8:
gcloud projects add-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/storage.admin --condition=None
gcloud projects add-iam-policy-binding $P --member=serviceAccount:$DEPLOYER --role=roles/serviceusage.serviceUsageAdmin --condition=None
```

Compara con `/tmp/deployer-roles-antes-$P.txt` y anota qué permiso faltaba para corregir el `.tf`.

**La contraseña.** No hay vuelta a la anterior: el state ya no la guarda. Si un servicio no conecta, repite §5 para ese servicio. Si el secret y el usuario no coinciden (p. ej. un apply cortado a mitad), sube `pg_app_password_version` a 2 en el default de `variables.tf`, aplica y repite §5.

**El canary no promueve.** `deploy-api` falla antes de mover tráfico si el tag no apunta a la revisión que midió `canary-verify` o si el servicio no queda al 100 % en ella. El canary queda al 1 %: sigue [`docs/qa/signup-canary-rollback.md`](../qa/signup-canary-rollback.md).

## 12. Rotaciones futuras

1. Sube el default de `pg_app_password_version` en `infrastructure/variables.tf` (no solo en un tfvars) en un PR.
2. Repite §3 (el plan solo debe mostrar `google_sql_user.app` update, la versión del secret `+/-` y los `terraform_data`), §4, §5 y §6.
