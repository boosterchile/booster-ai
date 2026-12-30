# Gateway TCP Teltonika en Compute Engine (spec .specs/gateway-teltonika-vm).
#
# Reemplaza al Deployment `telemetry-tcp-gateway` del clúster GKE Autopilot
# `booster-ai-telemetry` (compute.tf). En esta fase conviven los dos: la VM
# nace con su propio balanceador e IP, y el DNS (`telemetry` y
# `telemetry-tls`) sigue apuntando a GKE hasta que el PO cambie
# `telemetry_dns_target` a "vm" (networking.tf, wave-3-tls.tf). El clúster se
# borra en un PR posterior, después de validar.
#
# Piezas:
#   - MIG regional de 1 VM (COS, e2-small) con autohealing. Cada deploy es un
#     rolling replace con surge: la VM nueva entra al balanceador y pasa el
#     health check antes de que se borre la anterior.
#   - Network LB externo passthrough (backend service regional) con una sola
#     forwarding rule para 5027 y 5061 sobre una IP estática nueva.
#   - La VM no tiene IP pública. Sale a internet (Let's Encrypt, imagen de
#     certbot) por el Cloud NAT existente (wave-3-tls.tf).
#   - Certificado TLS de `telemetry-tls`: Let's Encrypt por DNS-01, guardado
#     en el secreto `telemetry-tls-cert` para que todas las VM usen el mismo
#     (cloud-init en telemetry-gateway-vm/cloud-init.yaml.tftpl).
#
# Sin pérdida de telemetría: el gateway hace ACK al equipo solo después de
# publicar en Pub/Sub (connection-handler.ts); el Teltonika guarda en memoria
# los registros sin ACK y los reenvía al reconectar.

locals {
  telemetry_gateway_name       = "telemetry-gateway"
  telemetry_gateway_tag        = "telemetry-gateway"
  telemetry_gateway_plain_port = 5027
  telemetry_gateway_tls_port   = 5061
  telemetry_gateway_image_repo = "${var.region}-docker.pkg.dev/${google_project.booster_ai.project_id}/${google_artifact_registry_repository.containers.repository_id}/telemetry-tcp-gateway"

  # Tag que mueve el paso vm-deploy de cloudbuild.production.yaml. Cada VM
  # nueva lo resuelve a digest al arrancar.
  telemetry_gateway_image_tag = "vm-prod"

  # Logs del contenedor del gateway en las dos plataformas mientras conviven:
  # GKE (k8s_container `gateway`) y la VM (COS los manda a `cos_containers`).
  telemetry_gateway_log_resource = <<-EOT
    (
      (resource.type="k8s_container" AND resource.labels.container_name="gateway")
      OR (resource.type="gce_instance" AND log_id("cos_containers") AND labels."compute.googleapis.com/resource_name"=~"^${local.telemetry_gateway_name}-")
    )
  EOT
}

# =============================================================================
# Cuenta de servicio de la VM (solo lo que usa el gateway)
# =============================================================================

resource "google_service_account" "telemetry_gateway_vm" {
  account_id   = "telemetry-gateway-vm"
  display_name = "Gateway Teltonika (VM)"
  description  = "Runtime del gateway Teltonika en Compute Engine: publica en telemetry-events y crash-traces, lee database-url, lee y renueva telemetry-tls-cert."
  project      = google_project.booster_ai.project_id
}

resource "google_pubsub_topic_iam_member" "telemetry_gateway_vm_publish_events" {
  project = google_project.booster_ai.project_id
  topic   = google_pubsub_topic.telemetry_events.name
  role    = "roles/pubsub.publisher"
  member  = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_pubsub_topic_iam_member" "telemetry_gateway_vm_publish_crash" {
  project = google_project.booster_ai.project_id
  topic   = google_pubsub_topic.crash_traces.name
  role    = "roles/pubsub.publisher"
  member  = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_secret_manager_secret_iam_member" "telemetry_gateway_vm_database_url" {
  project   = google_project.booster_ai.project_id
  secret_id = google_secret_manager_secret.secrets["database-url"].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_artifact_registry_repository_iam_member" "telemetry_gateway_vm_pull" {
  project    = google_project.booster_ai.project_id
  location   = google_artifact_registry_repository.containers.location
  repository = google_artifact_registry_repository.containers.name
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_project_iam_member" "telemetry_gateway_vm_project" {
  for_each = toset([
    "roles/logging.logWriter",
    "roles/monitoring.metricWriter",
    "roles/cloudtrace.agent",
  ])

  project = google_project.booster_ai.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

# certbot (DNS-01) crea y borra el TXT `_acme-challenge` en la zona principal.
# Roles a medida que sugiere la documentación del plugin dns-google (no
# dns.admin): editar registros en la zona y listar zonas en el proyecto. Aun
# así, quien tome el gateway puede editar registros de la zona; riesgo
# aceptado en esta fase y anotado en la spec.
resource "google_project_iam_custom_role" "certbot_zone_editor" {
  project     = google_project.booster_ai.project_id
  role_id     = "certbotZoneEditor"
  title       = "Certbot - Zone Editor"
  description = "Registros DNS para el DNS-01 de Let's Encrypt (gateway Teltonika en VM)."

  permissions = [
    "dns.changes.create",
    "dns.changes.get",
    "dns.changes.list",
    "dns.resourceRecordSets.create",
    "dns.resourceRecordSets.delete",
    "dns.resourceRecordSets.list",
    "dns.resourceRecordSets.update",
  ]
}

resource "google_project_iam_custom_role" "certbot_zone_lister" {
  project     = google_project.booster_ai.project_id
  role_id     = "certbotZoneLister"
  title       = "Certbot - Zone Lister"
  description = "Listar zonas DNS para el DNS-01 de Let's Encrypt (gateway Teltonika en VM)."

  permissions = [
    "dns.managedZones.get",
    "dns.managedZones.list",
  ]
}

resource "google_dns_managed_zone_iam_member" "telemetry_gateway_vm_dns_editor" {
  project      = google_project.booster_ai.project_id
  managed_zone = google_dns_managed_zone.main.name
  role         = google_project_iam_custom_role.certbot_zone_editor.id
  member       = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_project_iam_member" "telemetry_gateway_vm_dns_lister" {
  project = google_project.booster_ai.project_id
  role    = google_project_iam_custom_role.certbot_zone_lister.id
  member  = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

# =============================================================================
# Certificado TLS compartido (lo escribe la VM; Terraform solo crea el secreto)
# =============================================================================

resource "google_secret_manager_secret" "telemetry_tls_cert" {
  secret_id = "telemetry-tls-cert"
  project   = google_project.booster_ai.project_id

  replication {
    auto {}
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    purpose    = "telemetry-gateway-tls"
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "telemetry_gateway_vm_tls_read" {
  project   = google_project.booster_ai.project_id
  secret_id = google_secret_manager_secret.telemetry_tls_cert.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

resource "google_secret_manager_secret_iam_member" "telemetry_gateway_vm_tls_write" {
  project   = google_project.booster_ai.project_id
  secret_id = google_secret_manager_secret.telemetry_tls_cert.secret_id
  role      = "roles/secretmanager.secretVersionAdder"
  member    = "serviceAccount:${google_service_account.telemetry_gateway_vm.email}"
}

# =============================================================================
# Red: IP estática, firewall
# =============================================================================

resource "google_compute_address" "telemetry_gateway_vm" {
  name         = "booster-telemetry-vm-ip"
  project      = google_project.booster_ai.project_id
  region       = var.region
  address_type = "EXTERNAL"

  description = "IP del Network LB del gateway Teltonika en Compute Engine (5027 y 5061). El DNS apunta acá cuando telemetry_dns_target = \"vm\"."

  depends_on = [google_project_service.apis]
}

# Los equipos Teltonika se conectan desde IP móviles: el ingreso es abierto,
# igual que en las reglas que GKE crea para sus Services LoadBalancer. Con
# passthrough los health checks de Google llegan por los mismos puertos.
resource "google_compute_firewall" "telemetry_gateway_ingress" {
  name    = "${local.telemetry_gateway_name}-teltonika"
  project = google_project.booster_ai.project_id
  network = google_compute_network.vpc.name

  description = "Teltonika TCP 5027 y TLS 5061 hacia el gateway en Compute Engine (incluye health checks del LB)."
  direction   = "INGRESS"
  priority    = 1000

  allow {
    protocol = "tcp"
    ports    = [tostring(local.telemetry_gateway_plain_port), tostring(local.telemetry_gateway_tls_port)]
  }

  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.telemetry_gateway_tag]

  log_config {
    metadata = "EXCLUDE_ALL_METADATA"
  }
}

# Diagnóstico por SSH solo por IAP (OS Login, sin llaves del proyecto).
resource "google_compute_firewall" "telemetry_gateway_iap_ssh" {
  name    = "${local.telemetry_gateway_name}-iap-ssh"
  project = google_project.booster_ai.project_id
  network = google_compute_network.vpc.name

  description = "SSH al gateway Teltonika solo desde el rango de IAP TCP forwarding."
  direction   = "INGRESS"
  priority    = 1000

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }

  source_ranges = ["35.235.240.0/20"]
  target_tags   = [local.telemetry_gateway_tag]
}

# =============================================================================
# Plantilla y MIG
# =============================================================================

resource "google_compute_instance_template" "telemetry_gateway" {
  name_prefix  = "${local.telemetry_gateway_name}-"
  project      = google_project.booster_ai.project_id
  region       = var.region
  machine_type = var.telemetry_gateway_machine_type

  description = "Gateway Teltonika en COS. La imagen la resuelve el arranque desde el tag ${local.telemetry_gateway_image_tag}."
  tags        = [local.telemetry_gateway_tag]

  labels = {
    env        = var.environment
    managed_by = "terraform"
    app        = "telemetry-tcp-gateway"
  }

  disk {
    source_image = "cos-cloud/cos-stable"
    boot         = true
    auto_delete  = true
    disk_size_gb = 20
    disk_type    = "pd-balanced"

    disk_encryption_key {
      kms_key_self_link = google_kms_crypto_key.compute_disk.id
    }
  }

  # Sin access_config: sin IP pública. Entra por el LB, sale por Cloud NAT.
  network_interface {
    subnetwork = google_compute_subnetwork.private.id
  }

  service_account {
    email  = google_service_account.telemetry_gateway_vm.email
    scopes = ["cloud-platform"]
  }

  scheduling {
    automatic_restart   = true
    on_host_maintenance = "MIGRATE"
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    enable-oslogin            = "TRUE"
    block-project-ssh-keys    = "TRUE"
    enable-guest-attributes   = "TRUE"
    google-logging-enabled    = "true"
    google-monitoring-enabled = "true"

    user-data = templatefile("${path.module}/telemetry-gateway-vm/cloud-init.yaml.tftpl", {
      project_id      = google_project.booster_ai.project_id
      registry_host   = "${var.region}-docker.pkg.dev"
      image_repo      = local.telemetry_gateway_image_repo
      image_tag       = local.telemetry_gateway_image_tag
      db_secret       = google_secret_manager_secret.secrets["database-url"].secret_id
      tls_secret      = google_secret_manager_secret.telemetry_tls_cert.secret_id
      tls_domain      = "telemetry-tls.${var.domain}"
      acme_email      = var.telemetry_tls_acme_email
      certbot_image   = var.telemetry_gateway_certbot_image
      topic_telemetry = google_pubsub_topic.telemetry_events.name
      topic_crash     = google_pubsub_topic.crash_traces.name
      plain_port      = local.telemetry_gateway_plain_port
      tls_port        = local.telemetry_gateway_tls_port
    })
  }

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [google_kms_crypto_key_iam_member.gce_disk_encrypter]
}

# Autohealing: más lento que el del LB para no reciclar la VM por un blip.
resource "google_compute_region_health_check" "telemetry_gateway_autohealing" {
  name    = "${local.telemetry_gateway_name}-autohealing"
  project = google_project.booster_ai.project_id
  region  = var.region

  check_interval_sec  = 20
  timeout_sec         = 5
  healthy_threshold   = 2
  unhealthy_threshold = 3

  tcp_health_check {
    port = local.telemetry_gateway_plain_port
  }
}

resource "google_compute_region_health_check" "telemetry_gateway_lb" {
  name    = "${local.telemetry_gateway_name}-lb"
  project = google_project.booster_ai.project_id
  region  = var.region

  check_interval_sec  = 10
  timeout_sec         = 5
  healthy_threshold   = 2
  unhealthy_threshold = 3

  tcp_health_check {
    port = local.telemetry_gateway_plain_port
  }
}

resource "google_compute_region_instance_group_manager" "telemetry_gateway" {
  name               = local.telemetry_gateway_name
  project            = google_project.booster_ai.project_id
  region             = var.region
  base_instance_name = local.telemetry_gateway_name
  target_size        = 1

  description = "Gateway Teltonika: 1 VM; cada deploy la reemplaza con surge (vm-deploy en cloudbuild.production.yaml)."

  version {
    name              = "primary"
    instance_template = google_compute_instance_template.telemetry_gateway.self_link_unique
  }

  named_port {
    name = "teltonika-tcp"
    port = local.telemetry_gateway_plain_port
  }

  named_port {
    name = "teltonika-tls"
    port = local.telemetry_gateway_tls_port
  }

  auto_healing_policies {
    health_check      = google_compute_region_health_check.telemetry_gateway_autohealing.id
    initial_delay_sec = 300
  }

  # Regional: surge y unavailable valen 0 o al menos el número de zonas (3).
  # 0 no disponibles: la VM vieja se borra recién cuando la nueva está sana.
  update_policy {
    type                         = "PROACTIVE"
    minimal_action               = "REPLACE"
    replacement_method           = "SUBSTITUTE"
    instance_redistribution_type = "NONE"
    max_surge_fixed              = 3
    max_unavailable_fixed        = 0
  }

  wait_for_instances = false
}

# =============================================================================
# Network LB externo passthrough
# =============================================================================

resource "google_compute_region_backend_service" "telemetry_gateway" {
  name                  = local.telemetry_gateway_name
  project               = google_project.booster_ai.project_id
  region                = var.region
  protocol              = "TCP"
  load_balancing_scheme = "EXTERNAL"
  health_checks         = [google_compute_region_health_check.telemetry_gateway_lb.id]

  # Al sacar una VM del backend (rolling replace) sus conexiones siguen hasta
  # 60 s; el gateway ya drena al recibir SIGTERM.
  connection_draining_timeout_sec = 60

  backend {
    group          = google_compute_region_instance_group_manager.telemetry_gateway.instance_group
    balancing_mode = "CONNECTION"
  }
}

resource "google_compute_forwarding_rule" "telemetry_gateway" {
  name                  = local.telemetry_gateway_name
  project               = google_project.booster_ai.project_id
  region                = var.region
  ip_address            = google_compute_address.telemetry_gateway_vm.address
  ip_protocol           = "TCP"
  load_balancing_scheme = "EXTERNAL"
  ports                 = [tostring(local.telemetry_gateway_plain_port), tostring(local.telemetry_gateway_tls_port)]
  backend_service       = google_compute_region_backend_service.telemetry_gateway.id
}

# =============================================================================
# Deploy desde Cloud Build (github-deployer), mínimo necesario
# =============================================================================
# vm-deploy (scripts/deploy/deploy_gateway_vm.sh): mueve el tag vm-prod
# (artifactregistry.writer, ya lo tiene), hace rolling replace del MIG, espera
# que quede estable y lee guest attributes y la salud del backend.

resource "google_project_iam_custom_role" "telemetry_gateway_deployer" {
  project     = google_project.booster_ai.project_id
  role_id     = "telemetryGatewayDeployer"
  title       = "Deploy del gateway Teltonika en VM"
  description = "Rolling replace del MIG telemetry-gateway y lectura de su estado. Lo usa github-deployer en vm-deploy."

  permissions = [
    "compute.instanceGroupManagers.get",
    "compute.instanceGroupManagers.update",
    "compute.instanceGroupManagers.use",
    "compute.instanceGroups.get",
    "compute.instanceTemplates.useReadOnly",
    "compute.instances.get",
    "compute.instances.list",
    "compute.instances.getGuestAttributes",
    "compute.regionBackendServices.get",
    "compute.regionOperations.get",
    "compute.zoneOperations.get",
  ]
}

resource "google_project_iam_member" "github_deployer_telemetry_gateway" {
  project = google_project.booster_ai.project_id
  role    = google_project_iam_custom_role.telemetry_gateway_deployer.id
  member  = "serviceAccount:${google_service_account.github_deployer.email}"
}

# El rolling replace recrea VM que corren como telemetry-gateway-vm.
resource "google_service_account_iam_member" "github_deployer_acts_as_gateway_vm" {
  service_account_id = google_service_account.telemetry_gateway_vm.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.github_deployer.email}"
}

# =============================================================================
# Sonda del canary del api como Cloud Run Job (reemplaza el Job de GKE)
# =============================================================================
# canary-sleep crea un Cloud Run Job efímero con Direct VPC egress en
# booster-ai-private que manda los GET de health al tag del canary
# (scripts/deploy/canary_probe_cloud_run.sh). Corre como esta cuenta, sin
# roles: solo hace GET a /health y /health/signup-flow.

resource "google_service_account" "canary_probe" {
  account_id   = "canary-probe"
  display_name = "Sonda del canary del api"
  description  = "Cloud Run Job efímero de canary-sleep (cloudbuild.production.yaml). Sin roles: solo GET de health al tag del canary."
  project      = google_project.booster_ai.project_id
}

resource "google_service_account_iam_member" "github_deployer_acts_as_canary_probe" {
  service_account_id = google_service_account.canary_probe.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.github_deployer.email}"
}

# =============================================================================
# Observabilidad de la VM
# =============================================================================

# Cada health check del LB abre y cierra una conexión sin datos y el gateway
# lo registra como "conexión cerrada". Se descarta ese ruido al ingerir.
resource "google_logging_project_exclusion" "telemetry_gateway_health_checks" {
  name        = "telemetry-gateway-health-checks"
  project     = google_project.booster_ai.project_id
  description = "Conexiones vacías de los health checks del LB y del chequeo local al gateway Teltonika en VM."

  filter = <<-EOT
    resource.type="gce_instance"
    log_id("cos_containers")
    jsonPayload.message="conexión cerrada"
    jsonPayload.recordsReceived=0
    jsonPayload.sourceIp=~"^(::ffff:)?(35\.191\.|209\.85\.15[2-5]\.|209\.85\.20[4-7]\.|127\.0\.0\.1$)"
  EOT

  disabled = false
}

# La alerta es la general `uptime_failures` (monitoring.tf): cubre todo
# uptime check del proyecto, por host y check_id, con 2+ regiones en falso.
resource "google_monitoring_uptime_check_config" "telemetry_gateway_vm" {
  for_each = {
    plano = local.telemetry_gateway_plain_port
    tls   = local.telemetry_gateway_tls_port
  }

  display_name = "Telemetry gateway VM ${each.key} ${each.value}"
  project      = google_project.booster_ai.project_id
  timeout      = "10s"
  period       = "60s"

  tcp_check {
    port = each.value
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = google_project.booster_ai.project_id
      host       = google_compute_address.telemetry_gateway_vm.address
    }
  }
}

output "telemetry_gateway_vm_ip" {
  description = "IP del Network LB del gateway Teltonika en VM. Para probar antes del corte: nc -vz <ip> 5027 y openssl s_client -connect <ip>:5061 -servername telemetry-tls.<dominio>."
  value       = google_compute_address.telemetry_gateway_vm.address
}
