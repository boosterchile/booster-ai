# Cloud Build private worker pool — Trivy IaC #17, #30 (GKE Control Plane public).
#
# Antes: master_authorized_networks_config incluia 0.0.0.0/0 porque
# Cloud Build default pool no tiene IPs estables y necesita acceso al
# control plane GKE para `kubectl set image deployment/telemetry-tcp-gateway`.
# El default pool usa IPs efimeras de Google's serverless infra.
#
# Despues: private worker pool con VPC peering. Workers viven en una
# subnet privada de NUESTRO VPC (range 10.x.0.0/24 reservado) y pueden
# alcanzar el GKE control plane via authorized network.
#
# Costo: precio de lista de private pools por minuto de build
# (https://cloud.google.com/build/pricing): e2-highmem-4 USD 0,0176/min
# (antes e2-standard-8, USD 0,024/min). Un release de prod dura ~65-70 min,
# 30 de ellos en la ventana del canary.
#
# Tradeoff: builds dentro del pool tienen acceso al VPC interno (Cloud SQL
# privada, Redis, Pub/Sub) — ya no necesitan VPC connector aparte para tests
# de integracion en CI. Bonus.

resource "google_cloudbuild_worker_pool" "production" {
  name     = "booster-production-pool"
  project  = google_project.booster_ai.project_id
  location = var.region

  worker_config {
    # e2-highmem-4 (4 vCPU, 32GB). El build de telemetry-tcp-gateway
    # cayo con exit 137 (falta de memoria) en e2-standard-2 (2 vCPU, 8GB) y
    # se subio a e2-standard-8 (8 vCPU, 32GB) por la RAM, no por CPU.
    # highmem-4 conserva los 32GB con la mitad de vCPU y cuesta 27% menos
    # por minuto. Los builds van con cache de capas (cloudbuild.production.yaml,
    # buildx-setup), asi que la menor CPU pesa menos en el tramo de build.
    machine_type = "e2-highmem-4"

    # Disk default 100GB es suficiente para cache + intermediate layers de
    # los 6 servicios buildeados en paralelo en cloudbuild.production.yaml.
    disk_size_gb = 100

    # External IP via NAT controlado por Google. Necesario para que workers
    # pull-een images base de docker.io / nginx-unprivileged hub. Si en el
    # futuro mirroreamos todo a Artifact Registry, podemos setear true para
    # full air-gap.
    no_external_ip = false
  }

  network_config {
    peered_network = google_compute_network.vpc.id
    # Sub-range dentro del peering /24 — Google asigna /29 por default a los
    # workers individuales. Dejarlo en default para balancear con el pool size.
  }

  depends_on = [
    google_service_networking_connection.private_vpc,
    google_project_service.apis,
  ]
}

# Output convenience — usado en cloudbuild.production.yaml options.pool.name
# y referenciado en cualquier futuro flag --worker-pool de gcloud builds submit.
output "cloudbuild_worker_pool_name" {
  description = "Resource name del Cloud Build private worker pool. Pasar a `gcloud builds submit --worker-pool` o setear en options.pool.name del cloudbuild.yaml."
  value       = google_cloudbuild_worker_pool.production.id
}

# ---------------------------------------------------------------------------
# Rango de peering del antiguo pool DR (ADR-081).
#
# El worker pool `booster-production-pool-dr` se destruye con el clúster.
# Esta address INTERNA se queda: está en reserved_peering_ranges de
# google_service_networking_connection.private_vpc (data.tf) y ese argumento
# es force-new. Sacarla recrea el peering y tira la IP privada de Cloud SQL.
# No es una IP pública; el costo es ~0.
# ---------------------------------------------------------------------------

resource "google_compute_global_address" "cloudbuild_pool_range_dr" {
  name          = "booster-cloudbuild-pool-range-dr"
  project       = google_project.booster_ai.project_id
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 24
  network       = google_compute_network.vpc.id
}

# =============================================================================
# Bucket de fuentes de Cloud Build (`<proyecto>_cloudbuild`)
# =============================================================================
# `gcloud builds submit` sube el código a este bucket antes de construir. En
# prod se creó a mano el 2026-04-24, igual que el permiso de la cuenta de
# deploy sobre él; por eso el primer deploy de staging (2026-11-24) falló con
# «The user is forbidden from accessing the bucket»: en un proyecto nuevo el
# bucket no existe y `github-deployer` no puede crearlo ni leerlo.
#
# Queda declarado para todos los entornos. En prod se adopta el existente con
# el bloque `import` de más abajo y, en el mismo apply, pasa a tener la
# configuración del resto de los buckets del proyecto (cifrado, versiones,
# registro de accesos), que el creado a mano no tenía.
resource "google_storage_bucket" "cloudbuild_source" {
  name     = "${var.project_id}_cloudbuild"
  project  = google_project.booster_ai.project_id
  location = upper(var.region)

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Trivy IaC AVD-GCP-0066: cifrado en reposo con la key operacional
  # compartida. Los tarballs llevan el código fuente completo del repo.
  encryption {
    default_kms_key_name = google_kms_crypto_key.storage_operational.id
  }

  # Trivy IaC AVD-GCP-0078: versiones para recuperar un tarball pisado o
  # borrado; las reglas de abajo acotan el costo.
  versioning {
    enabled = true
  }

  # Trivy IaC AVD-GCP-0077: accesos al bucket dedicado de logs.
  logging {
    log_bucket        = google_storage_bucket.access_logs.name
    log_object_prefix = "cloudbuild-source/"
  }

  # Cada tarball sirve solo para su build. 30 días cubren reintentos y
  # diagnóstico de un build fallido sin acumular código indefinidamente.
  lifecycle_rule {
    condition {
      age = 30
    }
    action {
      type = "Delete"
    }
  }

  lifecycle_rule {
    condition {
      age        = 7
      with_state = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  labels = {
    env        = var.environment
    managed_by = "terraform"
    purpose    = "cloudbuild-source"
  }

  depends_on = [
    google_project_service.apis,
    google_kms_crypto_key_iam_member.gcs_encrypter_operational,
  ]
}

import {
  for_each = var.environment == "prod" ? toset(["existente"]) : toset([])
  to       = google_storage_bucket.cloudbuild_source
  id       = "${var.project_id}_cloudbuild"
}

# `gcloud builds submit` consulta el bucket antes de subir (storage.buckets.get),
# permiso que `roles/storage.objectAdmin` de proyecto no trae. Acotado a este
# bucket: es el mismo rol que la cuenta ya tiene en prod.
resource "google_storage_bucket_iam_member" "cloudbuild_source_deployer" {
  bucket = google_storage_bucket.cloudbuild_source.name
  role   = "roles/storage.legacyBucketWriter"
  member = "serviceAccount:${google_service_account.github_deployer.email}"
}

# Lectura de los tarballs: el build corre como `github-deployer`
# (cloudbuild.production.yaml, `serviceAccount`) y lee de aquí la fuente que
# `gcloud builds submit` subió. legacyBucketWriter no trae storage.objects.get;
# antes lo daba roles/storage.objectAdmin a nivel de proyecto, que se quitó
# (spec despliegue-endurecido). Acotado a este bucket.
resource "google_storage_bucket_iam_member" "cloudbuild_source_deployer_reader" {
  bucket = google_storage_bucket.cloudbuild_source.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.github_deployer.email}"
}
