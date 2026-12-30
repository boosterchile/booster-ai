variable "project_id" {
  type = string
}

variable "region" {
  type = string
}

variable "service_name" {
  type        = string
  description = "Nombre del Cloud Run service (ej. booster-ai-api)"
}

variable "service_account_email" {
  type        = string
  description = "SA de runtime del service"
}

variable "container_image" {
  type        = string
  description = "URL completa de la imagen Docker en Artifact Registry"
  default     = "gcr.io/cloudrun/placeholder" # placeholder hasta primer deploy real
}

variable "port" {
  type    = number
  default = 8080
}

variable "min_instances" {
  type    = number
  default = 0
}

variable "max_instances" {
  type    = number
  default = 10
}

variable "cpu" {
  type    = string
  default = "1"
}

variable "cpu_idle" {
  type        = bool
  default     = true
  description = <<-EOT
    Cloud Run CPU allocation. `true` (default) = "CPU only during request
    processing" — correcto para servicios request/push-driven (la mayoría),
    ahorra costo al permitir scale-to-zero efectivo. `false` = "CPU always
    allocated" — REQUERIDO para servicios con trabajo de fondo continuo, p.ej.
    un consumidor Pub/Sub StreamingPull dentro del container (el loop de pull
    NO es request-driven, así que con cpu_idle=true queda CPU-throttled entre
    requests y deja de consumir). Usar junto con min_instances>=1.
  EOT
}

variable "memory" {
  type    = string
  default = "512Mi"
}

variable "concurrency" {
  type        = number
  default     = 80
  description = <<-EOT
    SIN EFECTO: no está conectada al recurso (main.tf no la lee). Cloud Run usa
    su default (80) o el valor que haya quedado vivo. Para fijar la
    concurrencia usar `max_instance_request_concurrency`. Se deja tal cual
    porque conectarla cambiaría servicios vivos (telemetry-processor declara 10
    y corre con 160); unificar es un cambio aparte.
  EOT
}

variable "max_instance_request_concurrency" {
  type        = number
  default     = null
  description = <<-EOT
    Requests simultáneos por instancia (`template.max_instance_request_concurrency`).
    `null` (default) no lo gestiona: el provider lo trata como computed y no
    genera diff sobre el valor vivo. Fijarlo en servicios donde cada request
    ocupa mucha memoria, para que Cloud Run escale en vez de apilar requests
    en una instancia (ADR-085, document-service).
  EOT
}

variable "custom_audiences" {
  type        = list(string)
  default     = null
  description = <<-EOT
    Audiences extra que Cloud Run IAM acepta en el `aud` del ID token, además de
    la URL run.app que el servicio ya acepta. `null` (default) no las gestiona.
    Sirve para que el caller y el servicio compartan un `aud` que Terraform
    conoce antes de crear el servicio, sin el ciclo de leer `uri` (ADR-085,
    push de document-service).
  EOT
}

variable "timeout_seconds" {
  type    = number
  default = 300
}

variable "env_vars" {
  type    = map(string)
  default = {}
}

variable "secrets" {
  description = "Map de env var name → secret name en Secret Manager"
  type        = map(string)
  default     = {}
}

variable "vpc_connector" {
  type    = string
  default = null
}

variable "vpc_network" {
  description = "Red de la VPC para Direct VPC egress. Se usa solo con vpc_subnetwork."
  type        = string
  default     = null
}

variable "vpc_subnetwork" {
  description = "Subred para Direct VPC egress. Con valor, reemplaza a vpc_connector."
  type        = string
  default     = null
}

variable "vpc_network_tags" {
  description = "Network tags de las instancias con Direct VPC egress (para reglas de firewall)."
  type        = list(string)
  default     = []
}

variable "vpc_egress" {
  type    = string
  default = "PRIVATE_RANGES_ONLY" # enum API valores: ALL_TRAFFIC | PRIVATE_RANGES_ONLY
}

variable "public" {
  description = "Si true, el servicio es invocable sin autenticación"
  type        = bool
  default     = false
}

variable "labels" {
  type    = map(string)
  default = {}
}

variable "deletion_protection" {
  description = <<-EOT
    Protección contra destroy del Cloud Run service.
    Default false: Cloud Run es stateless, recrearlo con mismo nombre es seguro.
    La protección real de datos vive en Cloud SQL, Firestore y Cloud Storage (que sí tienen prevent_destroy).
    Si alguna vez se quiere proteger un service específico (ej. api con revisiones históricas importantes),
    pasar true explícitamente desde el módulo consumer.
  EOT
  type        = bool
  default     = false
}

variable "secret_versions_ready" {
  description = <<-EOT
    Lista de IDs de google_secret_manager_secret_version que deben existir antes de crear el service.
    Sin esto, Terraform puede intentar crear el Cloud Run antes de que los secrets referenciados
    tengan al menos una version, y la API falla con "Secret <x>/versions/latest was not found".
    Pasar `[for v in values(google_secret_manager_secret_version.placeholder) : v.id]` desde el consumer.
  EOT
  type        = list(string)
  default     = []
}

variable "traffic_managed_externally" {
  description = <<-EOT
    T13 SEC-001 Sprint 2b (sec-001-cierre §3 H1.2 SC-1.2.3 + ADR-052) — cuando `true`, el bloque
    `traffic` del Cloud Run service se añade al `lifecycle.ignore_changes`. Esto permite que un
    pipeline externo (Cloud Build canary deploy en `cloudbuild.production.yaml`) gestione el
    traffic split entre revisiones SIN que Terraform lo revierta al siguiente apply.

    **Scope**: SOLO el `service_api` lo activa (per spec §3 SC-1.2.3 + plan-sprint-2b T13 round
    3 P0-1 fix). Los demás servicios Cloud Run (web, matching-engine, telemetry-processor,
    notification, whatsapp-bot, document, etc.) mantienen `traffic_managed_externally
    = false` (default) → Terraform sigue gestionando 100% del traffic a la latest revision para
    ellos. Esto previene scope creep donde el canary pattern aplique unilateralmente.

    **Cuándo poner `true`**: el service tiene un canary deploy step en Cloud Build que rutea
    traffic vía `--tag` y `--to-tags` antes de promover la revisión medida. Sin este flag, el siguiente
    `terraform apply` revierte el split y mata el canary.
  EOT
  type        = bool
  default     = false
}

variable "ingress" {
  description = <<-EOT
    Ingress de red del Cloud Run service (qué orígenes pueden alcanzarlo a
    nivel de red, ANTES de IAM). Default `INGRESS_TRAFFIC_ALL` = el default
    real de Cloud Run v2 → preserva el comportamiento histórico de los 8
    servicios cuando no se override.

    Valores:
      - INGRESS_TRAFFIC_ALL: alcanzable directo por su URL *.run.app desde
        internet. NECESARIO para servicios que reciben webhooks externos
        directo al run.app sin pasar por el GCLB.
      - INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER: solo tráfico interno del
        proyecto (VPC, Cloud Scheduler/Tasks/Pub-Sub mismo proyecto,
        service-to-service) + el Application LB (GCLB + Cloud Armor). El
        *.run.app deja de ser alcanzable directo desde internet. Es el
        posture endurecido para servicios servidos vía GCLB (ADR-062).
      - INGRESS_TRAFFIC_INTERNAL_ONLY: solo interno, SIN LB — no usar en
        servicios públicos (rechaza al propio GCLB).
  EOT
  type        = string
  default     = "INGRESS_TRAFFIC_ALL"

  validation {
    condition = contains([
      "INGRESS_TRAFFIC_ALL",
      "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER",
      "INGRESS_TRAFFIC_INTERNAL_ONLY",
    ], var.ingress)
    error_message = "ingress debe ser INGRESS_TRAFFIC_ALL, INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER o INGRESS_TRAFFIC_INTERNAL_ONLY."
  }
}
