resource "google_cloud_run_v2_service" "service" {
  name     = var.service_name
  project  = var.project_id
  location = var.region

  # Ingress de red (ADR-062). Default ALL preserva el comportamiento; los
  # servicios servidos vía GCLB lo restringen a internal-and-cloud-LB.
  ingress = var.ingress

  # null = sin custom audiences (lo de siempre). Ver variables.tf.
  custom_audiences = var.custom_audiences

  deletion_protection = var.deletion_protection

  template {
    service_account = var.service_account_email
    timeout         = "${var.timeout_seconds}s"

    # null = no gestionado (computed en el provider): sin diff en los servicios
    # que no lo fijan. Ver variables.tf.
    max_instance_request_concurrency = var.max_instance_request_concurrency

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = var.max_instances
    }

    # Salida a la VPC: Direct VPC egress (vpc_subnetwork) o, si no se da,
    # el Serverless VPC connector (vpc_connector). Si vienen los dos, gana
    # Direct VPC: la API no acepta connector y network_interfaces juntos.
    dynamic "vpc_access" {
      for_each = var.vpc_subnetwork != null || var.vpc_connector != null ? [1] : []
      content {
        connector = var.vpc_subnetwork == null ? var.vpc_connector : null
        egress    = var.vpc_egress

        dynamic "network_interfaces" {
          for_each = var.vpc_subnetwork != null ? [1] : []
          content {
            network    = var.vpc_network
            subnetwork = var.vpc_subnetwork
            tags       = var.vpc_network_tags
          }
        }
      }
    }

    containers {
      image = var.container_image

      ports {
        container_port = var.port
      }

      resources {
        limits = {
          cpu    = var.cpu
          memory = var.memory
        }
        cpu_idle          = var.cpu_idle
        startup_cpu_boost = true
      }

      dynamic "env" {
        for_each = var.env_vars
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      # Startup probe: espera a que el container esté listo antes de ruutear
      startup_probe {
        http_get {
          path = "/health"
        }
        initial_delay_seconds = 5
        period_seconds        = 5
        failure_threshold     = 10
        timeout_seconds       = 2
      }

      # Liveness probe: reinicia si se cuelga
      liveness_probe {
        http_get {
          path = "/health"
        }
        period_seconds    = 30
        failure_threshold = 3
        timeout_seconds   = 2
      }
    }

    labels = merge(
      {
        managed_by = "terraform"
        service    = var.service_name
      },
      var.labels,
    )

    annotations = {
      "run.googleapis.com/execution-environment" = "gen2"
    }
  }

  # T13 SEC-001 Sprint 2b (SC-1.2.3 + ADR-052) — bloque `traffic` dinámico:
  # - var.traffic_managed_externally=false (default): el block
  #   se declara con TYPE_LATEST 100%. Terraform lo setea en el create
  #   inicial. Cloud Build subsequent deploys via `gcloud run services
  #   update --image` mueven traffic vía default Cloud Run behavior;
  #   ignore_changes abajo previene drift cosmético en applies posteriores.
  # - var.traffic_managed_externally=true (solo service_api): el block NO
  #   se declara. Cloud Build canary sequence (deploy-canary --no-traffic
  #   + route-canary --to-tags + deploy-api --to-revisions) gestiona el split
  #   sin que Terraform intervenga. El primer create del recurso usa el
  #   default de Cloud Run API (100% latest), que es safe.
  dynamic "traffic" {
    for_each = var.traffic_managed_externally ? [] : [1]
    content {
      type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
      percent = 100
    }
  }

  # `ignore_changes` SIEMPRE incluye `traffic`. Terraform no soporta
  # ignore_changes condicional via `concat` (requiere static list expr).
  # El control real del scoping de traffic management vive en el dynamic
  # block `traffic` arriba — cuando traffic_managed_externally=true, ese
  # block no se declara, y siempre-ignored evita any drift signal en
  # plans posteriores. Para los services con var=false, traffic se
  # crea una vez en el create inicial y Cloud Build deploys lo updatean
  # via gcloud (default Cloud Run behavior — single-revision deploys
  # mueven traffic implícitamente al latest).
  lifecycle {
    ignore_changes = [
      # Dejar que Cloud Build gestione las revisions/traffic después del primer apply
      template[0].containers[0].image,
      # NOTA: `template[0].revision` NO va en ignore_changes. Pinearlo (#472)
      # hacía que terraform reusara el nombre de la revisión viva al actualizar
      # config (ej. sumar un env) → Error 409 "revision already exists with
      # different configuration". Sin pinearlo, terraform manda revision vacío y
      # Cloud Run auto-nombra la nueva revisión (audit 2026-06-15, fix del apply
      # de safety fan-out). El `revision` queda como computed; el nombre real lo
      # pone Cloud Run/Cloud Build en cada deploy.
      # GCP/gcloud auto-injectan labels (commit, goog-terraform-provisioned) y
      # annotations (operation-id, run.googleapis.com/*) durante deploys que TF
      # no controla. Sin ignore_changes acá, cada `terraform plan` mostraba
      # diff de los services Cloud Run. Decisión documentada en ADR-013.
      template[0].labels,
      template[0].annotations,
      template[0].execution_environment,
      # Cloud Run v2 expone un block `scaling` top-level (manual scaling mode)
      # separado del `template.scaling` que SÍ usamos. La API lo echo-ea de
      # vuelta con explicit-zeros; cada apply lo intenta remover y reaparece
      # en el siguiente plan. Loop sin fin de drift cosmético — el módulo
      # nunca lo declara, así que nadie lo está modificando intencionalmente.
      scaling,
      client,
      client_version,
      # T13: traffic siempre ignorado (ver comment del dynamic traffic block).
      traffic,
    ]
  }

  # Forzar orden: secrets con versiones antes del service.
  # `terraform_data.wait_for_secret_versions` encapsula var.secret_versions_ready,
  # así que dependiendo de él propagamos el orden al recurso Cloud Run.
  depends_on = [
    terraform_data.wait_for_secret_versions,
  ]
}

# Null resource que fuerza que los secret versions estén creados antes del service.
# Usamos su output como depends_on del Cloud Run para propagar el orden.
resource "terraform_data" "wait_for_secret_versions" {
  input = var.secret_versions_ready
}

# Acceso público o autenticado
resource "google_cloud_run_v2_service_iam_member" "invoker" {
  count    = var.public ? 1 : 0
  project  = var.project_id
  location = google_cloud_run_v2_service.service.location
  name     = google_cloud_run_v2_service.service.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "url" {
  value = google_cloud_run_v2_service.service.uri
}

output "name" {
  value = google_cloud_run_v2_service.service.name
}
