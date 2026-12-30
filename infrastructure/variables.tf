variable "project_id" {
  description = "GCP project ID (con sufijo numérico si el nombre base ya estaba tomado)"
  type        = string
  default     = "booster-ai-494222"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{5,29}$", var.project_id))
    error_message = "project_id debe ser 6-30 chars, lowercase, alfanumérico + guiones."
  }
}

variable "billing_account" {
  description = "Billing Account ID (formato: XXXXXX-XXXXXX-XXXXXX)"
  type        = string
  sensitive   = false
}

variable "organization_id" {
  description = <<-EOT
    GCP Organization ID. El proyecto booster-ai-494222 está bajo la organization
    de boosterchile.com (435506363892). Mantener seteado para evitar que
    terraform intente desvincular el proyecto del org en cada plan (drift).
  EOT
  type        = string
  default     = "435506363892"
}

variable "region" {
  description = "Región GCP principal (todos los recursos regionales aquí)"
  type        = string
  default     = "southamerica-west1" # Santiago, Chile
}

variable "dr_region" {
  description = <<-EOT
    Región que usaba el DR frío (ADR-081 la retiró). La variable se
    conserva para que un tfvars que todavía la setee no falle el plan.
    Ningún recurso la lee. Reactivar DR es un ADR nuevo.
  EOT
  type        = string
  default     = "us-central1"
  validation {
    condition     = can(regex("^[a-z0-9-]+$", var.dr_region))
    error_message = "dr_region debe ser un nombre válido de región GCP."
  }
}

variable "zone" {
  description = "Zona por defecto (para recursos zonales puntuales)"
  type        = string
  default     = "southamerica-west1-a"
}

variable "environment" {
  description = "Environment label (prod/staging/dev). Controla ciertos sizing."
  type        = string
  default     = "prod"
  validation {
    condition     = contains(["prod", "staging", "dev"], var.environment)
    error_message = "environment debe ser uno de: prod, staging, dev."
  }
}

variable "domain" {
  description = "Dominio principal del producto"
  type        = string
  default     = "boosterchile.com"
}

# -----------------------------------------------------------------------------
# Identidad humana — Workspace groups (ADR-010 + Trivy IaC AVD-GCP-0008)
# -----------------------------------------------------------------------------
# Migracion 2026-05-09: bindings IAM a nivel proyecto se asignan a grupos
# Workspace en lugar de users individuales. Beneficios:
# - Trivy "IAM granted directly to user" cierra (best practice de scaling)
# - Onboarding/offboarding de un dev = agregar/quitar miembro del grupo,
#   sin terraform apply
# - Audit trail de membresia centralizado en Workspace Admin
#
# CREATE-FIRST: los grupos deben existir en Workspace ANTES del terraform
# apply (sino apply falla con "principalNotFound"). Crearlos con:
#
#   gcloud identity groups create admins@boosterchile.com \
#     --organization=$ORG_ID \
#     --display-name="Booster AI - Admins"
#
#   gcloud identity groups create engineers@boosterchile.com \
#     --organization=$ORG_ID \
#     --display-name="Booster AI - Engineers"
#
# Luego agregar miembros via Workspace Admin UI o:
#   gcloud identity groups memberships add \
#     --group-email=admins@boosterchile.com \
#     --member-email=dev@boosterchile.com

variable "admins_group" {
  description = <<-EOT
    Workspace group con rol Owner del proyecto.
    Miembros tipicos: founders / org admins / business owners.
    Default: admins@boosterchile.com (incluye dev@ + contacto@).
  EOT
  type        = string
  default     = "admins@boosterchile.com"
}

variable "engineers_group" {
  description = <<-EOT
    Workspace group con acceso operacional: Cloud SQL (cloudsql.client +
    instanceUser) y bastion IAP (iap.tunnelResourceAccessor + osLogin).
    Miembros tipicos: developers, SREs, on-call.
    Default: engineers@boosterchile.com (inicialmente solo dev@).
  EOT
  type        = string
  default     = "engineers@boosterchile.com"
}

# Mantenido como variable por compatibilidad — pero el default ahora apunta
# al grupo. Si se quiere bindings extra (ej. user:freelance@... temporal)
# se puede agregar en tfvars.local sin tocar este default.
variable "human_owners" {
  description = "IAM members con rol Owner. Default usa group:admins@... (Trivy AVD-GCP-0008)."
  type        = set(string)
  default = [
    "group:admins@boosterchile.com",
  ]
}

# -----------------------------------------------------------------------------
# GitHub repo — para Workload Identity Federation
# -----------------------------------------------------------------------------
variable "github_repository" {
  description = "Repo GitHub en formato owner/repo (para WIF subject matching)"
  type        = string
  default     = "boosterchile/booster-ai"
}

# ID numérico del repo (`gh api repos/boosterchile/booster-ai --jq .id`). Si no
# está vacío, el provider de WIF exige además `assertion.repository_id` igual a
# este valor: el nombre owner/repo se puede volver a registrar si el repo se
# borra o se renombra; el ID no. Vacío = solo se compara el nombre (iam.tf).
variable "github_repository_id" {
  description = "ID numérico del repo de GitHub para la condición del provider WIF. Vacío: no se exige."
  type        = string
  default     = ""
  validation {
    condition     = can(regex("^[0-9]*$", var.github_repository_id))
    error_message = "github_repository_id debe ser el ID numérico del repo (solo dígitos) o vacío."
  }
}

# -----------------------------------------------------------------------------
# Cloud SQL
# -----------------------------------------------------------------------------
# Versión de la contraseña de Postgres de `booster_app` (data.tf). La contraseña
# no se guarda en el state: Terraform la genera efímera y la escribe en Cloud
# SQL y en el secreto `database-url` solo cuando esta versión cambia. Subirla
# (1 → 2 → …) rota la contraseña; hay que seguir la lista de verificación de
# docs/runbooks/despliegue-endurecido.md (rollout de los servicios que la leen).
# Cambiarla en el default, no solo en un tfvars: el drift check usa el default.
variable "pg_app_password_version" {
  description = "Versión de la contraseña de booster_app. Cambiarla rota la contraseña (ver docs/runbooks/despliegue-endurecido.md)."
  type        = number
  default     = 1
  validation {
    condition     = var.pg_app_password_version >= 1 && floor(var.pg_app_password_version) == var.pg_app_password_version
    error_message = "pg_app_password_version debe ser un entero mayor o igual a 1."
  }
}

variable "cloudsql_tier" {
  description = "Cloud SQL machine tier (db-custom-N-M formato)"
  type        = string
  # ADR-034 (2026-05-13): right-sized desde db-custom-2-7680 → db-custom-1-6144
  # tras auditoría que mostró uso real 30d: CPU avg 3.9% (max 23.7%), RAM avg
  # 47.6% (max 48.4% ≈ 3.7 GB). Nuevo tier deja headroom 47% CPU y 38% RAM.
  # Mantiene REGIONAL HA. Cuando entren clientes con tráfico productivo, subir
  # primero a db-custom-2-8192 y luego escalar con monitoring real.
  default = "db-custom-1-6144" # 1 vCPU, 6 GB RAM
}

variable "cloudsql_backup_retention_days" {
  description = "Días de retención de backups automáticos"
  type        = number
  default     = 30
}

variable "cloudsql_high_availability" {
  description = "true = REGIONAL (HA con failover automático); false = ZONAL (single-zone)."
  type        = bool
  # Pre-comercial: ZONAL (sin standby; caída de zona = BD no disponible, RTO
  # minutos-1h con backups + PITR). Volver a true al firmar B2B con SLA 99.9%.
  # Ver .specs/cost-optimization-precomercial.
  default = false
}

# -----------------------------------------------------------------------------
# Memorystore Redis
# -----------------------------------------------------------------------------
variable "redis_tier" {
  description = "Redis tier: BASIC (single node) o STANDARD_HA (con failover)"
  type        = string
  # Pre-comercial: BASIC (cache medido practicamente vacio). STANDARD_HA al
  # firmar B2B con SLA. Ver .specs/cost-optimization-precomercial.
  default = "BASIC"
}

variable "redis_memory_gb" {
  description = "Memoria Redis en GB"
  type        = number
  default     = 1
}

# -----------------------------------------------------------------------------
# T3 SEC-001 — Migration ordering gating
# -----------------------------------------------------------------------------
# Si true, runMigrations falla → server NO arranca (fail-closed). Si false,
# loguea ERROR y continúa (legacy). Default false en Sprint 1 prod; flip a
# true en Sprint 2 cuando entren las migraciones nuevas (demo_accounts,
# signup_requests). Staging Cloud Run debería correr con true desde el
# merge de T3 — gap: no hay staging GCP hoy (ver release.yml:60-65 +
# docs/qa/migration-ordering.md §Staging gap).
variable "strict_migration_ordering" {
  description = "Si true, runMigrations falla → server NO arranca (fail-closed). Si false, loguea ERROR y continúa (legacy)."
  type        = bool
  default     = false
}

# -----------------------------------------------------------------------------
# Budget alert
# -----------------------------------------------------------------------------
variable "monthly_budget_usd" {
  description = "Equivalente en USD del budget mensual de la cuenta de facturación (CLP 450.000, gestionado fuera de Terraform: ver project.tf). Solo alimenta la pestaña Forecast del dashboard (MONTHLY_BUDGET_USD × dólar del día)."
  type        = number
  # CLP 450.000 / 964 CLP por USD (dólar observado del 2026-09-28) ≈ 467.
  default = 467
}

variable "alert_email" {
  description = "Email para alertas de billing + monitoring"
  type        = string
  default     = "dev@boosterchile.com"
}

# -----------------------------------------------------------------------------
# WhatsApp / Twilio
# -----------------------------------------------------------------------------
variable "twilio_from_number" {
  description = <<-EOT
    Twilio WhatsApp From number (E.164 con +). Producción usa +19383365293
    (Booster AI sender registrado 2026-04-29 via Embedded Sign-Up con WABA
    874993441667738, Meta Business 7158708094223068). El sandbox compartido
    +14155238886 queda como fallback documental — cambiar acá si hay que
    rollbackear el sender real (ver docs/runbooks/twilio-sender-registration.md).
  EOT
  type        = string
  default     = "+19383365293"
  validation {
    condition     = can(regex("^\\+\\d+$", var.twilio_from_number))
    error_message = "twilio_from_number debe estar en formato E.164 con +."
  }
}

# NOTA: las variables `content_sid_offer_new` y `content_sid_chat_unread`
# se eliminaron en el refactor 2026-05-07. Los Content SIDs de Twilio
# ahora viven en Secret Manager (`content-sid-offer-new` y
# `content-sid-chat-unread`) y se montan como secret env vars en
# el Cloud Run del api (ver compute.tf > module.service_api > secrets).
#
# Razón: cuando vivían como variables Terraform con default vacío, un
# apply sin override en tfvars.local blanqueaba el live value, rompiendo
# el dispatcher WhatsApp. Con Secret Manager el valor persiste entre
# applies independiente de tfvars.
#
# Para cargar/rotar los valores ver docs/runbooks/load-content-sids.md.

# ---------------------------------------------------------------------------
# GKE master_authorized_networks operadores (Trivy IaC #17, #30)
# ---------------------------------------------------------------------------
# IPs adicionales de operadores que necesitan kubectl directo al control
# plane GKE (sin pasar por IAP). Default empty — populate en tfvars.local
# o tfvars.$ENV.
#
# Cloud Build private pool y IAP TCP CIDR ya estan whitelisted por default
# en compute.tf y dr-region.tf. Esta variable es para excepciones puntuales
# (ej. ingenieros con IP estatica que prefieren no usar IAP).
#
# Ejemplo terraform.tfvars:
#   gke_operator_authorized_cidrs = [
#     { cidr = "192.0.2.42/32",  name = "office-static" },
#     { cidr = "203.0.113.0/24", name = "vpn-egress" },
#   ]
variable "gke_operator_authorized_cidrs" {
  description = "CIDRs de operadores con kubectl directo al GKE master (sin IAP). Cada item: {cidr, name}."
  type = list(object({
    cidr = string
    name = string
  }))
  default = []
}

# ---------------------------------------------------------------------------
# Matching engine v2 — feature flag + pesos custom (ADR-033)
# ---------------------------------------------------------------------------
# Activación del scoring multifactor con backhaul awareness. Cuando es
# `false` (default), el matching usa v1 capacity-only — el path actual,
# bit-exacto. Cuando es `true`, el orchestrator hace lookups extras
# (trips activos del carrier, histórico 7d, ofertas 90d, tier) y aplica
# `scoreCandidateV2`.
#
# Rollout plan:
#   1. Mantener `false` en main mientras se evalúa con backtest UI
#      (/app/platform-admin/matching).
#   2. Si las corridas muestran delta favorable, override a `true` en
#      `tfvars.prod` o `terraform.tfvars.local` y aplicar.
#   3. Monitorear 7d con métricas habituales (offer acceptance rate,
#      time-to-match, distribución de empresas con offer).
#   4. Si métricas estables, mantener; sino, revertir el flag (`false`
#      en variables.tf o tfvars).
#
# Flip es reversible sin redeploy de código — solo cambia env var via
# `terraform apply` (Cloud Run respawneará la revision en segundos).
variable "matching_algorithm_v2_activated" {
  description = "Activa el scoring multifactor v2 con backhaul awareness (ADR-033). false = v1 capacity-only."
  type        = bool
  # Activado en prod desde 2026-05-07 (operación validada con backtest).
  # Durante 2026-05-13 el valor parecía "true" por bug en config.ts
  # (`z.coerce.boolean("false") === true`). Tras fix del booleanFlag, el
  # valor real era `false` y la lógica server colapsó al v1.
  # Restauro a `true` explícito para mantener producción en V2.
  default = true
}

# Pesos custom JSON para los componentes del scoring v2. Empty string →
# usa `DEFAULT_WEIGHTS_V2` del package matching-algorithm
# (0.40 capacidad / 0.35 backhaul / 0.15 reputacion / 0.10 tier). Útil
# para A/B testing post-launch sin redeploy de código.
#
# Shape esperado:
#   {"capacidad":0.4,"backhaul":0.35,"reputacion":0.15,"tier":0.1}
# Suma debe ser ≈ 1.0; el api hace validateWeights() runtime y cae a
# defaults con WARN log si parsing falla.
variable "matching_v2_weights_json" {
  description = "JSON con pesos custom para scoring v2 (ADR-033). Empty → DEFAULT_WEIGHTS_V2 hardcoded."
  type        = string
  default     = ""
}

# ---------------------------------------------------------------------------
# ADR-035 Wave 4 — Auth universal RUT + clave numérica
# ---------------------------------------------------------------------------
# Cuando `true`, `/login` muestra selector de tipo usuario + form RUT +
# clave numérica para todos los roles. Default `false` mantiene el flow
# legacy (Google + email/password + reset).
#
# Rollout staged:
#   1. PR 1 (foundation backend): flag=false default. Endpoint
#      /auth/login-rut vivo pero sin uso del UI.
#   2. PR 2 (UI selector): flag=false default. Activar en staging para
#      smoke E2E. Si OK, activar en prod.
#   3. PR 3 (migración 30d): forzar rotación al login siguiente de
#      usuarios con email/password legacy.
#
# Flip es reversible sin redeploy de código.
variable "auth_universal_v1_activated" {
  description = "Activa el flow universal RUT + clave numérica (ADR-035). false = legacy email/password."
  type        = bool
  # Activado por Felipe (PO) 2026-05-13 tras merge de Waves 4 PR 1-3.
  # El cambio enciende el selector RUT+clave + modal forzado de rotación
  # para usuarios legacy en su próximo login. Flip reversible sin
  # redeploy de código — setear a `false` y `terraform apply` revierte
  # al flow legacy en segundos.
  default = true
}

# ---------------------------------------------------------------------------
# Impersonación auditada (#584 backend / #585 frontend / #586 gate) —
# platform-admin actúa como usuario no-admin, con escritura acotada a
# empresas `es_usuario_prueba` y auditoría en `eventos_impersonacion`. El guard de
# escritura, el mint, la auditoría, el banner y el picker ya están en main y
# testeados; este flag es el interruptor.
# ---------------------------------------------------------------------------
# Con `false`: POST /auth/impersonate y GET /auth/impersonate/targets
# responden 503 y el picker del platform-admin muestra "desactivada" (0
# impacto). Con `true`: la impersonación queda operativa.
#
# ⚠️ Este `default = true` deja el flag PREPARADO para encenderse, pero NO se
# enciende hasta un `terraform apply` deliberado del PO — no hay auto-apply en
# este repo (solo terraform-drift.yml, read-only). Flip reversible sin redeploy
# de código: setear a `false` + `terraform apply` revierte a 503 en segundos.
variable "impersonation_v1_activated" {
  description = "Activa la impersonación auditada (platform-admin ve-como usuario no-admin; escritura solo en empresas es_usuario_prueba). false = endpoints 503."
  type        = bool
  default     = true
}

# `.specs/mfa-admin-plataforma` — segundo factor obligatorio para el panel.
# Con `true`, toda ruta admin exige que la sesión haya completado el código
# TOTP (403 mfa_requerido si no) y `POST /auth/login-rut` rechaza a las cuentas
# con acceso al panel. Encenderlo SOLO después de que cada admin se enroló en
# `/app/perfil` (docs/runbooks/mfa-admin-plataforma.md); antes deja fuera a
# quien no tenga el factor. Apagarlo (`false` + apply) es la salida de
# emergencia: nueva revisión del api, sin redeploy de código.
variable "mfa_admin_plataforma_obligatorio" {
  description = "Exige segundo factor (TOTP) a los admins de plataforma en las rutas /admin y rechaza su login RUT + clave. false (default) = comportamiento actual. Encender solo con todos los admins enrolados."
  type        = bool
  default     = false
}

# Gobierna la CREACIÓN del cron `cobrar_memberships_mensual` (count=0/1).
variable "cobro_mensual_activado" {
  description = "Crea el Cloud Scheduler del cobro mensual de membresías. false (default) = NO se crea el cron (inerte). true = lo crea → dispara facturación mensual de carriers en tier pagado + dunning (MOVIMIENTO DE DINERO REAL). Activarlo es una decisión de NEGOCIO del PO; el rail de pago hoy está stubeado (ver scheduling.tf). El cron además arranca paused=true."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------
# SEC-001 H1.2 Sprint 2c-B T8 pre-apply (ADR-052 Accepted) — admin-approval
# signup-request flow
# ---------------------------------------------------------------------------
# Cuando `true`, activa el endpoint público POST /api/v1/signup-request +
# admin UI /admin/signup-requests (Sprint 2b PR2 T8/T10 wired pero gated por
# este flag). Cuando `false`, ambos retornan 503 "Coming soon" — no hay
# destino UX para rechazos del Cloud Function blocking-function (Sprint 2c-B
# T4+T5). Por eso este flag es hard precondition de T8 plan v4.
#
# Flip a `true` 2026-05-29 post ADR-052 Accepted + Sprint 2b T13 canary
# success (cloudbuild 8f4ec780). Reversible: `terraform apply` con default
# false revierte a "Coming soon" sin redeploy de código.
#
# REVERTIDO a `false` (fix round final-review, 2026-07-06, hallazgo R1):
# esta rama agrega el onboarding admin-provisioned (T1.4,
# `admin_provisioned_onboarding_enabled` más abajo, default `false`) — con
# la UI pública de `/solicitar-acceso` activa (`true`, como quedó desde el
# flip de 2026-05-29) pero el modo admin-provisioned todavía apagado, un
# approve real cae SILENCIOSAMENTE al modo legacy (precrea fila `users` sin
# token ni link one-shot) — `apps/api/src/routes/admin-signup-requests.ts`
# líneas 182-188, gateado por `ADMIN_PROVISIONED_ONBOARDING_ENABLED &&
# ONBOARDING_TOKEN_SIGNING_SECRET`. Fail-closed explícito: mientras este PR
# no esté seguido del runbook de activación completo (paso 5), el
# procesamiento admin de solicitudes queda apagado. OJO precisión: este flag
# gatea SOLO los endpoints admin (listar/approve/reject → 503); el POST
# público /api/v1/signup-request NO está gateado por diseño (spec §7.5/R6)
# y la UI /solicitar-acceso sigue viva — la cola acumula con 202 durante la
# ventana pre-flip y nadie puede aprobarla. El PO decide explícitamente
# cuándo reabrir el procesamiento junto con el modo admin-provisioned. Ver
# `docs/corfo/hito-2/runbook-activacion-onboarding.md` §Paso 0 (verificación
# de que prod corría con `true` desde <=2026-07-02 sin que el modo
# admin-provisioned estuviera listo).
# FLIP A `true` 2026-07-30 (paso 5 del runbook, decisión del PO): se abre el
# alta de clientes. Va junto con `admin_provisioned_onboarding_enabled` — abrir
# la cola SIN el modo admin-provisioned recrea el hallazgo R1 (approve legacy
# silencioso, sin token ni link). Revertir ambos a la vez o ninguno.
variable "signup_request_flow_activated" {
  description = "Procesamiento admin de signup-requests: list/approve/reject (el POST público no se gatea; SEC-001 H1.2 ADR-052)."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------------------
# W1.5 (runbook activación onboarding) — admin-provisioned onboarding
# ---------------------------------------------------------------------------
# onboarding-flow-redesign Fase 1 (T1.4) — KILL SWITCH del path de onboarding
# provisionado por admin (token one-shot HMAC, ver
# apps/api/src/services/onboarding-token.ts). Distinto de
# `signup_request_flow_activated` (admite/lista solicitudes) y de
# `EMPRESA_SELF_ONBOARDING_ENABLED` (path viejo self-service, que NUNCA se
# reenciende — SEC-001).
#
# FLIP A `true` 2026-07-30 — apply dedicado del PO (paso 5 del runbook), con
# las 4 condiciones verificadas ese día contra prod:
#   1. Reaper T1.7 agendado — `reap-orphan-onboarding-firebase` existe en
#      southamerica-east1, estado PAUSED (primer tick manual = paso 6, PENDIENTE).
#   2. Secret `onboarding-token-signing-secret` ROTADO — versión 2 (2026-07-07),
#      64 chars, ya no es el placeholder `ROTATE_ME_*` del denylist de
#      `assertStrongSecret`.
#   3. TTL 72h (OQ1) ratificado — acta 2026-07-06 en el runbook.
#   4. Sign-off security-auditor del modelo bearer-token — acta 2026-07-06.
# Evidencia del apply: plan `0 to add, 1 to change, 0 to destroy` (solo las 2
# env vars), revisión `booster-ai-api-00402-mr8` al 100% con la MISMA imagen
# (sha256:eee15d16…) que la anterior `00525-yus` — sin cambio de código.
# Distinto de `EMPRESA_SELF_ONBOARDING_ENABLED` (path viejo self-service, que
# NUNCA se reenciende — SEC-001).
# Ver `docs/corfo/hito-2/runbook-activacion-onboarding.md`.
variable "admin_provisioned_onboarding_enabled" {
  description = "Activa el onboarding admin-provisioned (token one-shot) — runbook-activacion-onboarding.md."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------------------
# ADR-036 Wave 5 — Wake-word "Oye Booster"
# ---------------------------------------------------------------------------
# Cuando `true`, la card "Activación por voz" en
# /app/conductor/configuracion es activa (toggle real, no
# "próximamente"). El conductor debe además opt-in para que la PWA
# escuche el wake-word "Oye Booster".
#
# Mantener `false` en prod hasta que el modelo custom `oye-booster-cl.ppn`
# esté entrenado con voces chilenas vía Picovoice Console (Wave 5 PR 2).
variable "wake_word_voice_activated" {
  description = "Activa wake-word \"Oye Booster\" en /app/conductor (ADR-036)."
  type        = bool
  default     = false
}

variable "wake_word_keyword_url" {
  description = "URL pública (con CORS hacia la web) del modelo oye-booster-cl.ppn de Porcupine (ADR-036, T10-22). Vacía = wake-word no disponible."
  type        = string
  default     = ""
}

variable "wake_word_model_url" {
  description = "URL pública (con CORS hacia la web) del modelo porcupine_params_es.pv (ADR-036, T10-22). Vacía = wake-word no disponible."
  type        = string
  default     = ""
}

# T10-23 (ADR-012 Capa 1) — eco-routing en tiempo real. Activar primero en
# staging (ADR-083) y después en prod con un viaje real de evidencia.
variable "eco_routing_realtime_activated" {
  description = "Activa la detección de congestión y las sugerencias de ruta al conductor (T10-23)."
  type        = bool
  default     = false
}

variable "mandato_cobro_activated" {
  description = "ADR-080 — mandato de cobro (Booster cobra al generador y libera al transportista). Encender solo con las seis precondiciones de §6 evidenciadas."
  type        = bool
  default     = false
}

variable "mandato_cobro_float_maximo_clp" {
  description = "ADR-080 §6.3 — tope del float de terceros en CLP (caja propia adelantada antes del cobro). 0 = Booster no adelanta caja propia."
  type        = number
  default     = 0

  validation {
    condition     = var.mandato_cobro_float_maximo_clp >= 0 && floor(var.mandato_cobro_float_maximo_clp) == var.mandato_cobro_float_maximo_clp
    error_message = "mandato_cobro_float_maximo_clp debe ser un entero >= 0."
  }
}

# ---------------------------------------------------------------------------
# Platform admin allowlist
# ---------------------------------------------------------------------------
# Emails (CSV) que pueden acceder a /app/platform-admin/* en la PWA y a
# /admin/* en el API. Operadores internos de Booster — NUNCA shippers,
# carriers ni stakeholders.
#
# Hasta acá la variable no estaba declarada en Terraform, así que el env
# var nunca llegaba a Cloud Run y el código defaulteaba a `''` (array
# vacío) → ningún email era admin → 403 al entrar a la UI. Bug en infra
# detectado durante UX review post-stack ADR-033.
#
# Para agregar/quitar admins: editar tfvars.local o tfvars.prod y aplicar.
variable "booster_platform_admin_emails" {
  description = "CSV de emails con acceso a las rutas /admin/* del API y la sección /app/platform-admin/* de la PWA."
  type        = string
  default     = "dev@boosterchile.com"
}

# ---------------------------------------------------------------------------
# Observability Dashboard (spec 2026-05-13)
# ---------------------------------------------------------------------------
variable "observability_dashboard_activated" {
  description = "Feature flag para el dashboard de observabilidad /app/platform-admin/observability. Default true."
  type        = bool
  default     = true
}

variable "billing_export_table" {
  description = "BigQuery table fully qualified que contiene el billing export. La tabla específica gcp_billing_export_v1_* se infiere del billing account id."
  type        = string
  default     = "booster-ai-494222.billing_export.gcp_billing_export_v1_019461_C73CDE_DCE377"
}

variable "google_workspace_domain" {
  description = "Dominio Google Workspace gestionado por Booster (e.g. boosterchile.com). Vacío deshabilita el tab Workspace del dashboard."
  type        = string
  default     = "boosterchile.com"
}

variable "google_workspace_impersonate_email" {
  description = "Email del admin del Workspace que la SA observability-workspace-reader impersona via Domain-Wide Delegation. Required cuando google_workspace_domain está seteado."
  type        = string
  default     = "dev@boosterchile.com"
}

# Precios USD/mes/seat de planes Google Workspace. Google no expone via API;
# el PO los actualiza cuando Google publica nuevos precios.
# Source: https://workspace.google.com/pricing (revisar trimestralmente).
variable "google_workspace_price_per_seat_usd_starter" {
  description = "USD/mes por seat de Business Starter"
  type        = number
  default     = 6
}

variable "google_workspace_price_per_seat_usd_standard" {
  description = "USD/mes por seat de Business Standard"
  type        = number
  default     = 12
}

variable "google_workspace_price_per_seat_usd_plus" {
  description = "USD/mes por seat de Business Plus"
  type        = number
  default     = 18
}

variable "google_workspace_price_per_seat_usd_enterprise" {
  description = "USD/mes por seat de Enterprise (precio aproximado, custom contracts típico)"
  type        = number
  default     = 30
}

variable "sre_webhook_url" {
  description = <<-EOT
    URL del incoming webhook para el segundo canal de alertas (Slack
    "Incoming Webhooks" o Google Chat space → Apps → Webhooks). Vacío =
    solo email (estado actual). Al poblarla, TODAS las alert policies
    notifican a ambos canales. Sensitive: la URL del webhook es un
    secreto de facto (quien la tenga puede postear al canal).
    Auditoría 2026-06-09: email único a dev@ era riesgo medio
    ("un email no leído de madrugada = incidente sin atender").
  EOT
  type        = string
  default     = ""
  sensitive   = true
}

# ---------------------------------------------------------------------------
# Hardening Secret Manager — readiness de content-sids (INC-2026-06-19 A7)
# ---------------------------------------------------------------------------
# El INC-2026-06-19: un secret `content-sid-*` creado con su placeholder
# `ROTATE_ME_*` (no-vacío) y MONTADO en service_api → config.ts lo valida con
# `^HX[a-fA-F0-9]+$` → el placeholder no matchea → `parseEnv` "Refusing to start"
# → la revisión nueva NO llega a READY → deploys bloqueados (sin impacto a
# usuarios: Cloud Run no enruta a una revisión que no arranca).
#
# Control preventivo (A7): un content-sid se MONTA en service_api SOLO si su flag
# acá es `true` (= ya tiene valor real cargado). `false`/ausente → NO se monta →
# la env var queda ausente → config.ts la trata como `undefined` (`.optional()`)
# → el service arranca y la feature (template WhatsApp) queda inactiva hasta que
# se cargue el valor real (`gcloud secrets versions add`) y se flippee el flag.
#
# El default lista los 4 que YA tienen valor real en prod (el api arranca sano
# montándolos hoy) → `terraform plan` sigue No changes. Un content-sid NUEVO se
# agrega a `local.content_sid_secret_names` (compute.tf) + a `local.secret_names`
# (security.tf) y entra **no-montado** por default (key ausente → `false`); recién
# se monta al cargarlo + agregar `"<name>" = true` acá. Apply en dos pasos a
# propósito: el placeholder nunca llega a tumbar el startup.
#
# Detective complementario: scripts/repo-checks/check-validated-secret-placeholders
# (cableado como gate en .github/workflows/terraform-drift.yml) falla el plan si un
# secret validado-por-formato queda placeholder y montado. Cubre también
# `twilio-account-sid` (validado `^AC`), no solo content-sids.
variable "content_sid_ready" {
  description = "Por content-sid (key = nombre del secret, ej. 'content-sid-offer-new'): true = valor real cargado → se monta en service_api; false/ausente = aún placeholder → NO se monta (evita el 'Refusing to start' del ^HX, INC-2026-06-19)."
  type        = map(bool)
  default = {
    "content-sid-offer-new"    = true
    "content-sid-chat-unread"  = true
    "content-sid-tracking"     = true
    "content-sid-safety-alert" = true
    # activacion_conductor_v2 (HX2e4c…991d) — APROBADA por Meta el 2026-08-05
    # como Utility. La versión 2 del secreto ya tiene el HX real cargado
    # (versión 1 era el placeholder ROTATE_ME), así que montarla es seguro.
    "content-sid-activacion-conductor" = true
  }
}

# -----------------------------------------------------------------------------
# Entornos (ADR-083): staging es un proyecto gemelo con este mismo root module.
# -----------------------------------------------------------------------------
variable "quota_project_id" {
  description = "Proyecto de cuota para las llamadas del proveedor. null = el propio proyecto (var.project_id). Solo se fija en el primer apply de un entorno nuevo, cuando su proyecto aún no existe; después se quita."
  type        = string
  default     = null
}

variable "tfstate_bucket" {
  description = "Bucket GCS del state remoto (backend). El SA de drift lo lee."
  type        = string
  default     = "booster-ai-tfstate-494222"

  # El state de prod guarda la contraseña de la base. Fuera de prod, este
  # bucket recibe bindings de identidades del entorno (SA de drift): nunca
  # puede ser el de prod.
  validation {
    condition     = var.environment == "prod" || var.tfstate_bucket != "booster-ai-tfstate-494222"
    error_message = "Fuera de prod, tfstate_bucket no puede ser el bucket de state de prod (booster-ai-tfstate-494222). Usa el bucket propio del entorno."
  }
}

# ---------------------------------------------------------------------------
# T10-04 (ADR-082) — correo saliente vía Resend
# ---------------------------------------------------------------------------
# true = la versión real de `resend-api-key` está cargada y el dominio está
# verificado en Resend → se monta RESEND_API_KEY en el api. Ver email.tf.
variable "resend_api_key_ready" {
  description = "true = resend-api-key tiene la key real y el dominio está verificado en Resend → se monta RESEND_API_KEY en service_api. false = no se monta y el correo se registra en el log sin enviarse."
  type        = bool
  default     = false
}

variable "resend_dns_records" {
  description = "Registros que Resend pide publicar para verificar el dominio, copiados de su panel. name es relativo al dominio (ej. 'send', 'resend._domainkey'); rrdatas en formato Cloud DNS (TXT entre comillas, MX con prioridad y punto final: '10 <host>.')."
  type = list(object({
    name    = string
    type    = string
    rrdatas = list(string)
  }))
  default = []

  validation {
    condition = alltrue([
      for r in var.resend_dns_records :
      contains(["TXT", "MX", "CNAME"], r.type) && r.name != "" && r.name != "@" && !endswith(r.name, ".") && length(r.rrdatas) > 0
    ])
    error_message = "Cada registro: type TXT, MX o CNAME; name relativo al dominio (sin '@' ni punto final); al menos un rrdata."
  }
}

# T10-21 — extracción del canal WhatsApp a notification-service
# (.specs/notification-service-t10-21/spec.md). Ambos OFF = envío directo de
# siempre. Orden de activación: sombra 3–7 días con divergencias = 0 → drill
# en staging → via_microservice. Rollback: apagar y re-aplicar.
variable "notifications_shadow" {
  description = "api envía WhatsApp directo Y publica en sombra a notification-events; el servicio compara hashes sin enviar."
  type        = bool
  default     = false
}

variable "notifications_via_microservice" {
  description = "api publica a notification-events y notification-service entrega por Twilio. Tiene precedencia sobre notifications_shadow."
  type        = bool
  default     = false
}

# T10-21 — ranking de matching en matching-engine
# (.specs/matching-engine-t10-21/spec.md). Ambos OFF = ranking en el api.
# Orden: sombra 3–7 días con divergencias = 0 → drill en staging →
# via_microservice. Rollback: apagar y re-aplicar.
variable "matching_shadow" {
  description = "El api decide el ranking en proceso y, tras el commit, lo compara contra matching-engine."
  type        = bool
  default     = false
}

# ADR-090 — elegibilidad por carga (spec matching-desde-la-carga).
# `vigente`: solo la regla de hoy. `sombra`: decide la regla de hoy y la nueva
# se calcula al lado; la diferencia queda en el log `matching: elegibilidad por
# carga` y en la métrica `matching_elegibilidad_comparaciones_total`. `activa`:
# decide la regla nueva; es una activación en producción y la decide el PO.
# Rollback: volver a `sombra` (o a `vigente`) y re-aplicar.
#
# FLIP A `activa` 2026-11-16 — pedido por el PO y aplicado por él con
# `-var=matching_elegibilidad_modo=activa` (revisión `booster-ai-api-00478-tkx`).
# El default pasa a `activa` para que un apply sin esa variable no devuelva
# prod a `sombra`. Con la flota sin carrocería declarada, la regla nueva solo
# ofrece cargas `carga_seca` y `otra`.
variable "matching_elegibilidad_modo" {
  description = "Modo de la elegibilidad por carga en el matching del api: vigente, sombra o activa."
  type        = string
  default     = "activa"

  validation {
    condition     = contains(["vigente", "sombra", "activa"], var.matching_elegibilidad_modo)
    error_message = "matching_elegibilidad_modo debe ser vigente, sombra o activa."
  }
}

# ADR-088 / spec ruta-parada-servicio §2 — API `/rutas` + UI `/app/rutas`.
# Apagada: `/rutas` responde 404 `not_found` y la PWA oculta la nav (lee
# `GET /feature-flags` → `rutas_api_activada`). Encenderla es activación en
# producción y la decide el PO. Rollback: `false` + re-aplicar (o
# `gcloud run services update … --update-env-vars=RUTAS_API_ACTIVADA=false`
# como interim; el siguiente apply de Terraform manda).
#
# FLIP A `true` 2026-11-16 — visto del PO («ok, dale») tras el paquete de
# evidencia matching sombra. El matching pasó a `activa` en un flip aparte, el
# mismo día (ver `matching_elegibilidad_modo`).
variable "rutas_api_activada" {
  description = "Enciende la API y la UI de rutas con varias paradas (ADR-088). false = /rutas 404 y nav oculta."
  type        = bool
  default     = true
}

variable "matching_via_microservice" {
  description = "El ranking que decide las offers lo calcula matching-engine (timeout 3 s, fallback local). Precede a matching_shadow."
  type        = bool
  default     = false
}

# ADR-085 — document-service consume `document.uploaded` por push en vez de
# StreamingPull (.specs/document-service-push/spec.md). Un solo flag mueve
# juntos la suscripción (push_config), el modo del worker
# (DOCUMENT_CONSUMER_MODE), min_instances y cpu_idle. OFF = pull como hoy
# (min=1, CPU siempre asignada). Encenderlo solo después del release que trae
# el endpoint push; rollback: apagar y re-aplicar.
# Encendido 2026-10-23 (decisión del PO, ADR-085 §11.1): el release
# 39875352139 de main 18ce8e22 ya trae el endpoint push. Rollback: spec §10.
variable "document_service_push" {
  description = "document-service recibe document.uploaded por push (Pub/Sub → POST /pubsub/document-uploaded) y escala a cero. false = StreamingPull con min_instances=1."
  type        = bool
  default     = true
}

# =============================================================================
# Gateway Teltonika en Compute Engine (telemetry-gateway-vm.tf)
# =============================================================================

variable "telemetry_gateway_machine_type" {
  description = "Tipo de máquina de la VM del gateway Teltonika. e2-small (2 vCPU compartidas, 2 GB): el pod de GKE pedía 0,5 vCPU y 1 GiB para ≤10 equipos, y el contenedor corre con --memory 1g. Ver .specs/gateway-teltonika-vm."
  type        = string
  default     = "e2-small"
}

variable "telemetry_dns_target" {
  description = "A dónde apuntan telemetry.<dominio> (5027) y telemetry-tls.<dominio> (5061): \"gke\" (Services LoadBalancer del clúster booster-ai-telemetry) o \"vm\" (Network LB del MIG telemetry-gateway). El corte es cambiar este valor y aplicar. Plan de corte en .specs/gateway-teltonika-vm/spec.md."
  type        = string
  default     = "gke"

  validation {
    condition     = contains(["gke", "vm"], var.telemetry_dns_target)
    error_message = "telemetry_dns_target debe ser \"gke\" o \"vm\"."
  }
}

variable "telemetry_dns_ttl" {
  description = "TTL (s) de los registros A telemetry y telemetry-tls. 300 durante la migración para que un cambio o un rollback de telemetry_dns_target llegue rápido a los equipos."
  type        = number
  default     = 300
}

variable "telemetry_tls_acme_email" {
  description = "Correo de la cuenta ACME de Let's Encrypt para el certificado de telemetry-tls (el mismo del ClusterIssuer de cert-manager)."
  type        = string
  default     = "dev@boosterchile.com"
}

variable "telemetry_gateway_certbot_image" {
  description = "Imagen de certbot con el plugin de Cloud DNS que la VM usa para emitir el certificado de telemetry-tls. Fijada por versión y digest (manifest list de v5.12.1 en Docker Hub, leído el 2026-12-30)."
  type        = string
  default     = "docker.io/certbot/dns-google:v5.12.1@sha256:f09d55b5b665eb72c7972040992ce6c2847d5b9f8ac2011bb4df9999a625ef89"
}
