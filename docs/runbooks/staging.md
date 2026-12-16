# Runbook — Crear y operar staging

Staging es un proyecto GCP gemelo de prod, gestionado con el mismo root module de Terraform ([ADR-083](../adr/083-staging-gemelo-y-extraccion-con-shadow.md)). Cada entorno tiene su bucket de state: prod usa `booster-ai-tfstate-494222` (prefijo `terraform/state`) y staging `booster-ai-tfstate-stg-494222` (prefijo `terraform/staging`).

Quién hace qué:

- **Lo ejecuta el PO**: crear el proyecto, facturación, `terraform apply` y secretos.
- **Ya está en el repo**: Terraform, workflows y este runbook.

## Lista de verificación previa (ADR-076)

- [ ] El bucket de state de staging existe: `gcloud storage buckets describe gs://booster-ai-tfstate-stg-494222`. Lo crea el `apply` de **prod** (`infrastructure/tfstate-staging.tf`); si no existe, corre primero el `plan`/`apply` de prod, que debe mostrar solo esa alta.
- [ ] La cuenta que ejecuta tiene `resourcemanager.projectCreator` en la org y `billing.user` en la cuenta de facturación.
- [ ] El ID `booster-ai-stg-494222` está disponible. Si no lo está, elegir otro y actualizarlo en el tfvars y en las variables de GitHub.
- [ ] Copiaste `infrastructure/environments/staging/terraform.tfvars.example` a `terraform.tfvars`, con `billing_account` completo.
- [ ] Revisaste el presupuesto: `monthly_budget_usd = 250`. El costo esperado es USD 150–250/mes (ADR-083).
- [ ] Corriste el `plan` en seco y guardaste la salida en `docs/runbooks/staging-plan-YYYY-MM-DD.txt` antes del `apply`.

## 1. Inicializar el state de staging

```bash
terraform -chdir=infrastructure init -reconfigure \
  -backend-config=environments/staging/backend.hcl
terraform -chdir=infrastructure workspace show   # debe decir "default"
```

`-reconfigure` cambia solo la ubicación del state. **Antes de cualquier comando contra prod**, vuelve con `terraform -chdir=infrastructure init -reconfigure`, sin `-backend-config`.

## 2. Plan en seco y apply

```bash
terraform -chdir=infrastructure plan \
  -var-file=environments/staging/terraform.tfvars -out=staging.plan
# revisar: todo debe ser "create"; ningún recurso con project=booster-ai-494222
terraform -chdir=infrastructure apply staging.plan
```

**No apliques con un «Deploy staging» en curso.** Si el `apply` actualiza un servicio de Cloud Run durante el canary, crea una revisión nueva, devuelve el tráfico al reparto anterior y la etiqueta del canary desaparece: `canary-verify` falla con «no se encontró revision con tag canary-…». Pasó el 2026-12-01 (deducido de las horas y del estado del servicio, no de un log que lo diga). Antes de aplicar, comprueba con `gh run list --workflow=release-staging.yml --limit 3` que no haya ninguno en `in_progress`; si se cruzaron, relanza el deploy con `gh workflow run release-staging.yml --ref main`.

**Proyecto de cuota en el arranque.** El tfvars de ejemplo trae `quota_project_id = "booster-ai-494222"`. Sin esa línea el primer `apply` falla al crear el proyecto con «Project 'projects/booster-ai-stg-494222' not found or deleted»: el proveedor factura cada llamada contra el proyecto del entorno, que todavía no existe. Cuando el `apply` termine completo, quita la línea y corre un `plan`: debe decir «No changes».

El primer `apply` crea el proyecto, habilita las APIs y levanta la red, Cloud SQL, Redis, Cloud Run (placeholder), Pub/Sub, KMS, buckets, GKE y la zona DNS `staging.boosterchile.com`. Si falla por APIs que todavía se están propagando, repite el `apply`: es idempotente.

El primer `apply` de staging (2026-11-24) tropezó cuatro veces. Tres quedaron corregidas en Terraform, sin probar todavía en un proyecto vacío: los datasets de BigQuery esperan a las APIs, la cuenta interna de Pub/Sub la pide `google_project_service_identity.pubsub`, y el permiso de cert-manager espera al clúster de GKE. La cuarta no tiene arreglo propio: si `google_bigquery_table.crash_events` queda marcada para recrearse tras un `apply` fallido, el siguiente se niega a borrarla (`deletion_protection`); se resuelve con `terraform untaint google_bigquery_table.crash_events`. Detalle en `.specs/staging-preparacion-defectos/spec.md`.

## 3. Secretos

**Antes del primer deploy** (es decir, antes de crear la variable `STAGING_PROJECT_ID` en GitHub), carga al menos `twilio-account-sid` con un Account SID de prueba (`AC…`). El `apply` lo crea con un placeholder y tres servicios lo validan al arrancar: api, notification-service y whatsapp-bot. El primer `apply` no falla por esto, porque los servicios nacen con una imagen placeholder; el primer deploy real sí.

El chequeo `check-validated-secret-placeholders.mjs` sobre el plan del primer `apply` de staging debe listar **solo** `twilio-account-sid`. Si lista algún `content-sid-*`, falta `content_sid_ready = {}` en tu `terraform.tfvars`.

Sigue [`secret-init-runbook.md`](secret-init-runbook.md) apuntando a `--project=booster-ai-stg-494222`:

- **Twilio**: credenciales de prueba, nunca las de prod.
- **Resend**: dominio y clave propios de staging, nunca los de prod. Hecho el 2026-11-30, en este orden:
  1. Agrega el dominio `staging.boosterchile.com` en Resend y copia sus tres registros (un TXT y dos CNAME) a `resend_dns_records` en el `terraform.tfvars` de staging.
  2. Aplica los registros con el state de staging. Si el plan completo trae cambios ajenos, acótalo con `-target='google_dns_record_set.resend'`. Vuelve después al backend de prod.
  3. Pulsa la verificación en Resend y espera a que el dominio figure verificado.
  4. Crea una API key con permiso solo de envío y restringida a ese dominio, y cárgala como versión nueva de `resend-api-key`.
  5. Deja `resend_api_key_ready` en verdadero en el `terraform.tfvars` de staging: es lo que monta la clave en el api. Sin eso, un `apply` completo la desmonta.
  6. Lanza «Deploy staging»: los servicios leen la versión `latest` del secreto solo al crear una revisión.
  7. Prueba con un alta de equipo (`/app/equipo`) hacia `delivered@resend.dev`, la dirección de pruebas de Resend. El api debe registrar «correo enviado» con el id de Resend. El alta de conductor no sirve para esto: además envía un WhatsApp al teléfono ingresado.
- **Firebase**: SA propio.
- **Token de GitHub del disparador nocturno** (`github-actions-dispatch-token`, `.specs/staging-deploy-scheduler/`). El primer `apply` habilita la API de Workflows y puede fallar al crear el Workflow justo después; un segundo `apply` lo resuelve (no comprobado). El `apply` crea el secreto con un placeholder; mientras no tenga el token real, el Workflow falla con 401 y staging despliega con el cron de GitHub, tarde.
  1. En GitHub, con la cuenta del PO: Settings → Developer settings → Fine-grained tokens → Generate new token. Resource owner `boosterchile`, solo el repositorio `booster-ai`, permiso de repositorio «Actions: Read and write» y ningún otro, con vencimiento.
  2. Carga el valor como versión nueva del secreto, desde la consola de Secret Manager del proyecto de staging. No lo pegues en un chat ni en un archivo del repo.
  3. Prueba: `gcloud scheduler jobs run lanzar-deploy-staging --location=southamerica-east1 --project=booster-ai-stg-494222`. La ejecución del Workflow `lanzar-deploy-staging` debe quedar en `SUCCEEDED` con resultado 204, y en Actions aparece una corrida de «Deploy staging» con evento `workflow_dispatch`.
  4. Antes de que venza: repite los pasos 1 y 2 y revoca el token anterior en GitHub. El Workflow lee la versión `latest` en cada ejecución.

Los secretos se cargan solo por Terraform o por la consola (CLAUDE.md).

## 4. Delegar el subdominio desde prod

```bash
terraform -chdir=infrastructure output -json dns_zone_name_servers   # aún con el state de staging
terraform -chdir=infrastructure init -reconfigure                     # volver a prod
```

En el `terraform.tfvars` de prod, define `staging_nameservers = [<los 4 NS>]` y ejecuta el `plan`/`apply` de prod (lista de verificación de `terraform-apply.md`). Ese `apply` agrega un solo registro NS, `staging.boosterchile.com`.

El registro DS de DNSSEC para el subdominio es opcional: sin él, la zona de staging se resuelve como no firmada.

## 5. Firebase / Identity Platform

Nada de esta sección está en Terraform, igual que en prod.

1. **App web.** El `apply` deja el proyecto `booster-ai-stg-494222` como proyecto Firebase, sin apps. En la consola de Firebase → Configuración del proyecto → «Tus apps», registra una app web (sin Hosting) y copia su configuración: `apiKey`, `appId`, `messagingSenderId`. El `apiKey` es la «Browser key (auto created by Firebase)».
2. **Dominio autorizado.** En Authentication → Configuración → «Dominios autorizados», agrega `app.staging.boosterchile.com`. El `apply` solo deja los dos dominios por defecto (`*.firebaseapp.com` y `*.web.app`), y sin este el inicio de sesión por ventana emergente o redirección falla desde la PWA. Terraform ignora esa lista (`authorized_domains` en `ignore_changes`).
3. **Maps.** Crea una API key restringida al referrer `https://app.staging.boosterchile.com/*` y a las APIs de Maps habilitadas en el proyecto.
4. **reCAPTCHA y App Check.** Firebase ya no deja registrar reCAPTCHA clásico en una app nueva (el campo de la clave secreta aparece deshabilitado), así que staging atestigua con **Fraud Defense** (reCAPTCHA Enterprise): `release-staging.yml` construye la PWA con `VITE_APPCHECK_PROVIDER=recaptcha-enterprise` (`.specs/app-check-fraud-defense/spec.md`). En la consola de reCAPTCHA, registra un sitio basado en puntuación con el dominio `app.staging.boosterchile.com` en el proyecto de staging. En Firebase → App Check → Apps → app web, registra el proveedor «Fraud Defense» con la **clave del sitio**; este proveedor no pide clave secreta. La misma clave del sitio va en `STAGING_VITE_RECAPTCHA_SITE_KEY`. Prod sigue con reCAPTCHA clásico hasta su propia migración: es una diferencia declarada entre los dos entornos.

Hecho en staging el 2026-11-24: los cuatro pasos, incluida la variable `STAGING_VITE_RECAPTCHA_SITE_KEY`. No se activó la aplicación obligatoria de App Check en ningún servicio.

## 6. GitHub

- **Variables de repositorio**:
  - `STAGING_PROJECT_ID=booster-ai-stg-494222`
  - `STAGING_API_URL=https://api.staging.boosterchile.com` — el API, sin slash final. La usa `release-staging.yml` para construir la PWA, registrar el webhook y probar `/health`. Si falta, el deploy falla en su primer paso.
  - `STAGING_URL=https://app.staging.boosterchile.com` — la PWA. Es la `BASE_URL` de Playwright en `e2e-staging.yml`, igual que `PRODUCTION_URL` en prod.
- **Environment `staging`**:
  - `STAGING_WIF_PROVIDER` y `STAGING_WIF_SERVICE_ACCOUNT_DEPLOY` (los outputs `wif_provider` y `wif_service_account_deploy` del state de staging)
  - `STAGING_VITE_FIREBASE_API_KEY`, `STAGING_VITE_FIREBASE_APP_ID`, `STAGING_VITE_FIREBASE_MESSAGING_SENDER_ID`
  - `STAGING_VITE_GOOGLE_MAPS_API_KEY`, `STAGING_VITE_RECAPTCHA_SITE_KEY`

**Orden.** Crea primero el Environment y todo lo demás; deja `STAGING_URL` y `STAGING_PROJECT_ID` para el final, juntas y con staging listo para recibir un deploy. `STAGING_URL` no es inocua por sí sola: en `e2e-staging.yml` hace que el job corra en cada PR y es la `BASE_URL` también del nightly, así que con la variable creada y sin PWA desplegada el E2E falla.

**Usuarios de prueba del E2E.** `scripts/db/seed-staging-e2e.sh` crea en staging dos empresas de prueba con su dueño (transportista y generador), con claves al azar que nunca se muestran, y deja en GitHub las variables y secretos `STAGING_E2E_*` que lee `e2e-staging.yml`. Sin ellos, las pruebas con sesión se saltan y corre solo el humo público. Detalle y guardas en `.specs/e2e-staging/spec.md`.

Con `STAGING_PROJECT_ID` definida:

- `release-staging.yml` despliega una vez por noche, con cada push que agrega o cambia una solicitud de release y a mano
  ([ADR-099](../adr/099-staging-nocturno-y-canary-sin-ventana.md); ver «Desplegar staging» en Operación). Mientras no exista, los jobs se saltan.
- `e2e-staging.yml` (nightly y PRs) pasa a correr contra staging en vez de prod.

## 7. Gateway de telemetría (GKE)

Instalado el 2026-11-30. El primer despliegue sigue [`bootstrap-gke-telemetry-gateway.md`](bootstrap-gke-telemetry-gateway.md) con el clúster de staging, con tres diferencias respecto de prod.

**1. El manifiesto tiene fijas dos IPs de prod**, la del servicio TCP y la del servicio TLS. Hay que reemplazar las dos, además del proyecto y la etiqueta de la imagen:

```bash
P=booster-ai-stg-494222
R=southamerica-west1
IP_TCP=$(gcloud compute addresses describe booster-telemetry-lb-ip --region=$R --project=$P --format='value(address)')
IP_TLS=$(gcloud compute addresses describe booster-telemetry-tls-lb-ip --region=$R --project=$P --format='value(address)')
SHA=$(gcloud run services describe booster-ai-api --region=$R --project=$P --format='value(spec.template.spec.containers[0].image)' | sed -E 's/.*://')
sed -e "s/34.176.238.106/${IP_TCP}/g" -e "s/34.176.1.94/${IP_TLS}/g" \
    -e "s/booster-ai-494222/${P}/g" \
    -e "s#telemetry-tcp-gateway:bootstrap#telemetry-tcp-gateway:${SHA}#" \
  infrastructure/k8s/telemetry-tcp-gateway.yaml | kubectl apply -f -
```

Antes de aplicar, comprobar que `kubectl config current-context` es el clúster de staging y que la salida del `sed` no menciona el proyecto ni las IPs de prod. Las IPs de staging hoy son `34.176.93.124` (TCP) y `34.176.73.109` (TLS).

**2. Antes del manifiesto** hacen falta el namespace `telemetry`, el secret `telemetry-gateway-secrets` con la clave `database-url` (leída de Secret Manager, sin imprimirla) y el permiso de Workload Identity para que `telemetry/telemetry-gateway-sa` actúe como `booster-cloudrun-sa`. Ese permiso no está en Terraform, igual que en prod.

**3. Staging no tiene cert-manager, así que el gateway corre solo por TCP.** El manifiesto apunta `TLS_CERT_PATH` y `TLS_KEY_PATH` a un certificado que en staging no existe, y el gateway se cae al arrancar (`ENOENT ... /etc/tls/tls.crt`, `CrashLoopBackOff`). Con las dos variables vacías, el listener TLS queda deshabilitado:

```bash
kubectl set env deployment/telemetry-tcp-gateway -n telemetry TLS_CERT_PATH="" TLS_KEY_PATH=""
kubectl rollout status deployment/telemetry-tcp-gateway -n telemetry --timeout=300s
```

El servicio TLS queda con su IP y el puerto 5061, sin nadie escuchando detrás. Para probar TLS en staging hay que instalar cert-manager y devolver las dos variables a su valor del manifiesto.

Desde ahí, Cloud Build actualiza la imagen con `kubectl set image`, igual que en prod. Como no vuelve a aplicar el manifiesto, el ajuste de TLS se conserva; un `kubectl apply` del manifiesto lo deshace y hay que repetirlo.

Comprobado el 2026-11-30: pod `1/1 Running`, log «listening for Teltonika plain TCP connections» y el puerto 5027 de `34.176.93.124` acepta conexiones desde fuera. Sin probar: un dispositivo real y la llegada de un evento a Pub/Sub.

## 8. Verificación

- [ ] `curl -fsS https://api.staging.boosterchile.com/health` responde 200.
- [ ] `Deploy staging` lanzado a mano con `forzar` termina en verde, y el resumen del run dice «despliega».
- [ ] El nightly E2E corre contra staging. Verifícalo en la URL del job.
- [ ] Ningún log de staging contiene datos de prod: staging se puebla solo con seeds.

## Operación

### Desplegar staging

`release-staging.yml` ([ADR-099](../adr/099-staging-nocturno-y-canary-sin-ventana.md)) corre en tres casos:

| Disparo | Qué hace |
|---|---|
| Noche, 06:30 UTC (03:30 en Chile en verano, 02:30 en invierno). Lo lanza Cloud Scheduler del proyecto de staging como `workflow_dispatch`; el cron de GitHub queda de respaldo y sale con horas de atraso: si para entonces se fusionó código, vuelve a desplegar | Despliega la punta de `main` salvo que ya esté en staging o que desde el último deploy exitoso solo haya cambiado documentación |
| Push a `main` que toca `.github/release-requests/**` | Despliega si agrega o modifica una solicitud: `release-on-request.yml` espera el E2E de staging sobre ese commit. Si solo borra o renombra, no |
| A mano | Sin `forzar`, la misma regla que la noche; con `forzar`, despliega siempre |

Documentación es `docs/**`, `.specs/**`, `**/*.md`, `playbooks/**`, `references/**` y `audit-outputs/**`; una solicitud de release no lo es.
El job `decidir` deja en el resumen del run si desplegó y por qué. Si no despliega, el run termina en verde y el E2E corre igual
sobre staging tal como está.

Si una noche no hay corrida a las 06:30 UTC, mira la ejecución del Workflow `lanzar-deploy-staging` (consola de staging,
Workflows, región `southamerica-east1`): un 401 es el token vencido o sin cargar (§3).

A mano, sobre `main`:

```bash
# Despliega si hay código nuevo desde el último deploy exitoso (o si ese deploy falló).
gh workflow run release-staging.yml --ref main
# Despliega siempre, aunque la punta ya esté en staging o solo haya cambiado documentación.
gh workflow run release-staging.yml --ref main -f forzar=true
```

En la web: Actions → «Deploy staging» → Run workflow, con o sin la casilla `forzar`. Para ver el motivo:
`gh run view <id>` o el resumen del run.

El canary de staging va sin ventana (`_CANARY_WINDOW_SECONDS=0`): la sonda manda sus GET de salud a la revisión nueva de una vez,
desde la VPC, y `canary-verify` aplica el mismo gate que prod (sin 5xx, error rate menor a 1 % y p95 menor a 500 ms) antes de
promover. Prod sigue con 30 min, y el pipeline rechaza la ventana 0 en el proyecto de prod.

- **Destruir staging** (si se decide): `terraform destroy` con el state de staging y lista de verificación. Cloud SQL tiene `deletion_protection = true` fijo en `data.tf`. Antes del destroy, desactívala solo en la instancia de staging (`gcloud sql instances patch <instancia> --no-deletion-protection --project=booster-ai-stg-494222`). Nunca toques el `.tf` ni prod.
- **State separado**: el state de prod guarda la contraseña de la base en texto plano. Por eso staging tiene bucket propio y ninguna identidad de staging recibe acceso al de prod. No apuntes `tfstate_bucket` ni `backend.hcl` de staging al bucket de prod.
- **Drift**: `terraform-drift.yml` vigila prod. Agregar un job de staging queda pendiente hasta que staging exista (ADR-083 §Consecuencias).

## Gaps conocidos (auditoría docs 2026-11-16)

Checklist en seco completo: [`docs/handoff/2026-11-16-staging-checklist-adr083.md`](../handoff/2026-11-16-staging-checklist-adr083.md). Resumen:

| Ítem | Quién | Estado |
|---|---|---|
| Terraform + workflows + este runbook en `main` | Repo | **Listo** |
| Proyecto `booster-ai-stg-494222`, billing, `apply`, secretos, Firebase | **PO** | Hecho al 2026-11-24, salvo reCAPTCHA v3 y App Check (§5, paso 4) y los secretos distintos de `twilio-account-sid` |
| Environment GitHub `staging` | **PO** | **Creado el 2026-11-24**, con las variables de WIF, Firebase, Maps y reCAPTCHA |
| Vars repo `STAGING_PROJECT_ID` / `STAGING_API_URL` / `STAGING_URL` | **PO** | `STAGING_API_URL` creada el 2026-11-24. `STAGING_URL` y `STAGING_PROJECT_ID` pendientes a propósito: van al final |
| Ambigüedad `STAGING_URL` (API en deploy vs PWA en E2E) | Repo | **Resuelta el 2026-11-23**: el deploy usa `STAGING_API_URL`; `STAGING_URL` queda para la PWA |
| Regla de Cloud Armor con el host de prod fijo | Repo | **Resuelta el 2026-11-23**: usa `api.${var.domain}` |
| Permisos de `cursor-agent@` sobre una SA que staging no tiene | Repo | **Resuelta el 2026-11-23**: solo se crean con `environment = "prod"` |
| El primer `apply` no podía crear el proyecto (era su propio proyecto de cuota) | Repo | **Resuelta el 2026-11-24**: `quota_project_id` durante el arranque |
| El primer `apply` exigió repetirlo y crear a mano la cuenta interna de Pub/Sub | Repo + **PO** | **Corregido el 2026-11-23** en Terraform (dependencias y `google_project_service_identity.pubsub`); falta el `apply` del alta en prod y en staging |
| El tfvars de staging montaba los cinco content-sid con placeholder | Repo | **Resuelta el 2026-11-23**: `content_sid_ready = {}` en el ejemplo. Quien ya copió el tfvars debe agregar esa línea |
| Staging podía leer el state de prod (bucket compartido) | Repo + **PO** | **Resuelta el 2026-11-23**: bucket propio, creado por el `apply` de prod de ese día |
| Job drift de staging | Repo (después de que exista el entorno) | Pendiente declarado |
| Nightly E2E contra prod | Deuda CLAUDE.md | Hasta que exista `STAGING_URL` |
