# Wave 2 D5 — Métricas custom + dashboards + alertas para el sistema
# de telemetría (gateway + processor + apps consumer de eventos AVL).
#
# Estrategia: metric-from-log con `google_logging_metric` para no
# requerir cambios en código (los logs estructurados Pino ya tienen los
# campos necesarios). Lo que requiere instrumentation OpenTelemetry
# (latency p99) queda como TODO en docs/runbooks/oncall-telemetry-incidents.md.
#
# ⚠️ CAMPO DEL MENSAJE = `jsonPayload.message` (no `jsonPayload.msg`).
# El logger Booster configura Pino con `messageKey: 'message'`
# (packages/logger/src/createLogger.ts). Los filtros originales usaban
# `jsonPayload.msg=...` → matcheaban 0 entradas → los log-metrics que SÍ se
# emiten (device_records_per_minute, tcp_connection_resets, parser_errors,
# crash_events, sms_fallback_received, y crash_trace_persistence_failures en
# crash-traces.tf) estuvieron MUERTOS desde su creación.
# (unplug_events y gnss_jamming_critical_events están muertos por OTRA razón:
# de eventName las emite telemetry-processor/src/panic-events.ts desde 2026-06-11.)
# Corregido 2026-06-08 (.specs/telemetry-monitoring-observability).

# =============================================================================
# LOGGING METRICS — derivadas de logs estructurados
# =============================================================================

# Records/min agregado por device — el log "avl packet procesado" del
# gateway tiene `imei` + `recordCount`. Cuenta=count del log filtrado.
resource "google_logging_metric" "device_records_per_minute" {
  name    = "telemetry/device_records_per_minute"
  project = google_project.booster_ai.project_id

  description = "AVL records procesados por device por minuto. Si =0 por 30min → device offline."

  filter = <<-EOT
    resource.type="k8s_container"
    resource.labels.container_name="gateway"
    jsonPayload.message="avl packet procesado"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Telemetry records per minute"
    labels {
      key         = "imei"
      value_type  = "STRING"
      description = "IMEI del device Teltonika"
    }
  }

  label_extractors = {
    "imei" = "EXTRACT(jsonPayload.imei)"
  }
}

# TCP connection resets — log "preamble inesperado" o "CRC inválido"
# del gateway indican corrupción/network issue.
resource "google_logging_metric" "tcp_connection_resets" {
  name    = "telemetry/tcp_connection_resets"
  project = google_project.booster_ai.project_id

  description = "Conexiones TCP cerradas por error de protocolo (preamble/CRC). Network Ping fallando o operador con jitter."

  filter = <<-EOT
    resource.type="k8s_container"
    resource.labels.container_name="gateway"
    severity>=WARNING
    (jsonPayload.message=~"preamble inesperado" OR jsonPayload.message=~"CRC inválido")
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "TCP connection resets"
  }
}

# Parser errors — packets malformados que llegan al gateway.
resource "google_logging_metric" "parser_errors" {
  name    = "telemetry/parser_errors"
  project = google_project.booster_ai.project_id

  description = "AVL parser errors. Si >5/min sostenido → cambio de protocolo del device o bug en el parser."

  filter = <<-EOT
    resource.type="k8s_container"
    resource.labels.container_name="gateway"
    jsonPayload.message="parse error, ack 0 + cerramos"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "AVL parser errors"
  }
}

# Choques que valen P0 — el processor logea "choque clasificado" una vez
# por choque, con su clasificación. Esta métrica cuenta los que valen P0.
#
# Cambiar las etiquetas obliga a reemplazar la métrica, y GCP no deja borrar
# una métrica que una alerta todavía usa (Error 400). Por eso lleva
# `create_before_destroy`, y un cambio de etiquetas exige además cambiarle el
# nombre (con el mismo nombre la creación choca con la existente): Terraform crea
# la métrica nueva, mueve a ella la alerta P0 y después borra la anterior.
# Monitoring tarda hasta 10 minutos en ver una métrica recién creada: si el
# primer `apply` falla con 404 al mover la alerta, se repite. El panel
# `telemetry_overview` ignora los cambios de su JSON: su gráfico de choques
# se repunta a mano en la consola.
resource "google_logging_metric" "crash_events" {
  name    = "telemetry/crash_events_p0"
  project = google_project.booster_ai.project_id

  lifecycle {
    create_before_destroy = true
  }

  description = "Choques que valen P0 (el camión quedó detenido o dejó de reportar). Cada incremento dispara alerta P0."

  # Los literales son CONTRATO con apps/telemetry-processor/src/procesar-choque.ts.
  # Un log "choque clasificado" por choque (registro de impacto, IO 247 = 1 o 6);
  # los registros de traza (2 a 5) ya no cuentan. Spec: .specs/alerta-choque-sin-ruido.
  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-telemetry-processor"
    jsonPayload.message="choque clasificado"
    (jsonPayload.clasificacion="choque_probable" OR jsonPayload.clasificacion="sin_datos_posteriores")
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Crash events total"
    labels {
      key         = "imei"
      value_type  = "STRING"
      description = "IMEI del device origen del crash"
    }
    labels {
      key         = "vehicle_id"
      value_type  = "STRING"
      description = "UUID del vehículo (puede ser empty si device pendiente)"
    }
    labels {
      key         = "patente"
      value_type  = "STRING"
      description = "Patente del vehículo (vacía si no se pudo resolver)"
    }
    labels {
      key         = "io247"
      value_type  = "STRING"
      description = "Valor del IO 247 en el registro del impacto (1 calibrado, 6 sin calibrar)"
    }
    labels {
      key         = "clasificacion"
      value_type  = "STRING"
      description = "choque_probable o sin_datos_posteriores"
    }
  }

  label_extractors = {
    "imei"          = "EXTRACT(jsonPayload.imei)"
    "vehicle_id"    = "EXTRACT(jsonPayload.vehicleId)"
    "patente"       = "EXTRACT(jsonPayload.patente)"
    "io247"         = "EXTRACT(jsonPayload.io247)"
    "clasificacion" = "EXTRACT(jsonPayload.clasificacion)"
  }
}

# Choques por revisar: el equipo marcó un choque pero el camión siguió su
# marcha o ya estaba detenido. Alerta de menor prioridad, sin aviso al cliente.
resource "google_logging_metric" "crash_por_revisar" {
  name    = "telemetry/crash_por_revisar"
  project = google_project.booster_ai.project_id

  description = "Choques marcados por el equipo que no valen P0 (el camión siguió andando o estaba detenido)."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-telemetry-processor"
    jsonPayload.message="choque clasificado"
    jsonPayload.clasificacion="por_revisar"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Choques por revisar"
    labels {
      key         = "imei"
      value_type  = "STRING"
      description = "IMEI del device origen"
    }
    labels {
      key         = "vehicle_id"
      value_type  = "STRING"
      description = "UUID del vehículo (puede ser empty si device pendiente)"
    }
    labels {
      key         = "patente"
      value_type  = "STRING"
      description = "Patente del vehículo (vacía si no se pudo resolver)"
    }
    labels {
      key         = "io247"
      value_type  = "STRING"
      description = "Valor del IO 247 en el registro del impacto (1 calibrado, 6 sin calibrar)"
    }
  }

  label_extractors = {
    "imei"       = "EXTRACT(jsonPayload.imei)"
    "vehicle_id" = "EXTRACT(jsonPayload.vehicleId)"
    "patente"    = "EXTRACT(jsonPayload.patente)"
    "io247"      = "EXTRACT(jsonPayload.io247)"
  }
}

# Equipo sin calibrar: el choque llegó con IO 247 = 6. Sirve para que alguien
# calibre el equipo; no dice nada sobre el choque. Literal "equipo sin
# calibrar" = CONTRATO con procesar-choque.ts.
resource "google_logging_metric" "crash_equipo_sin_calibrar" {
  name    = "telemetry/crash_equipo_sin_calibrar"
  project = google_project.booster_ai.project_id

  description = "Choques reportados por un equipo con el acelerómetro sin calibrar (IO 247 = 6)."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-telemetry-processor"
    jsonPayload.message="equipo sin calibrar"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Equipos sin calibrar"
    labels {
      key         = "imei"
      value_type  = "STRING"
      description = "IMEI del equipo sin calibrar"
    }
    labels {
      key         = "patente"
      value_type  = "STRING"
      description = "Patente del vehículo (vacía si no se pudo resolver)"
    }
  }

  label_extractors = {
    "imei"    = "EXTRACT(jsonPayload.imei)"
    "patente" = "EXTRACT(jsonPayload.patente)"
  }
}

# Unplug events (AVL 252) — emitido por telemetry-processor
# (src/panic-events.ts) al detectar el IO en cualquier record, incluidos
# los del path SMS fallback. DESBLOQUEADO 2026-06-11 (antes dependía del
# notification-service skeleton y producía 0 series — auditoría 2026-06-09).
# Los literales eventName/rawValue son CONTRATO con panic-events.ts.
resource "google_logging_metric" "unplug_events" {
  name    = "telemetry/unplug_events"
  project = google_project.booster_ai.project_id

  description = "Unplug events (AVL 252). Tamper alert — dispara alerta P0."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    (resource.labels.service_name="booster-ai-notification-service" OR resource.labels.service_name="booster-ai-telemetry-processor")
    jsonPayload.eventName="Unplug"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Unplug events total"
  }
}

# Bloqueo de GPS que vale P0 — el equipo entró a crítico (AVL 318 = 2) y a
# los 5 minutos seguía así con el camión en operación, o dejó de reportar
# con el motor encendido (.specs/alerta-jamming-sin-ruido). Emitido por
# telemetry-processor (src/procesar-bloqueo-gps.ts); los literales son un
# contrato con ese archivo.
#
# Sin etiquetas y con el mismo nombre a propósito: cambiar solo el filtro
# es una actualización en sitio y no toca la alerta P0 que la usa.
resource "google_logging_metric" "gnss_jamming_critical_events" {
  name    = "telemetry/gnss_jamming_critical_events"
  project = google_project.booster_ai.project_id

  description = "Bloqueos de GPS confirmados: críticos a los 5 minutos con el camión en operación, o sin datos posteriores con el motor encendido."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-telemetry-processor"
    jsonPayload.message="bloqueo de gps clasificado"
    jsonPayload.clasificacion!="por_revisar"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "GNSS Jamming critical events"
  }
}

# Bloqueos de GPS por revisar: el equipo entró a crítico pero terminó o bajó
# a advertencia antes de 5 minutos, o el camión no estaba en operación.
# Alerta de menor prioridad, sin aviso al cliente.
resource "google_logging_metric" "gnss_jamming_por_revisar" {
  name    = "telemetry/gnss_jamming_por_revisar"
  project = google_project.booster_ai.project_id

  description = "Bloqueos de GPS críticos que no valen P0 (terminaron antes de 5 minutos o el camión no estaba en operación)."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-telemetry-processor"
    jsonPayload.message="bloqueo de gps clasificado"
    jsonPayload.clasificacion="por_revisar"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Bloqueos de GPS por revisar"
    labels {
      key         = "imei"
      value_type  = "STRING"
      description = "IMEI del device origen"
    }
    labels {
      key         = "vehicle_id"
      value_type  = "STRING"
      description = "UUID del vehículo (puede ser empty si device pendiente)"
    }
    labels {
      key         = "patente"
      value_type  = "STRING"
      description = "Patente del vehículo (puede ser empty si no se pudo leer)"
    }
  }

  label_extractors = {
    "imei"       = "EXTRACT(jsonPayload.imei)"
    "vehicle_id" = "EXTRACT(jsonPayload.vehicleId)"
    "patente"    = "EXTRACT(jsonPayload.patente)"
  }
}

# SMS fallback — log del Cloud Run sms-fallback-gateway (Track B4).
resource "google_logging_metric" "sms_fallback_received" {
  name    = "telemetry/sms_fallback_received"
  project = google_project.booster_ai.project_id

  description = "SMS recibidos del fallback gateway. Si >0 → algún device sin GPRS."

  filter = <<-EOT
    resource.type="cloud_run_revision"
    resource.labels.service_name="booster-ai-sms-fallback-gateway"
    jsonPayload.message=~"sms fallback procesado"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "SMS fallback received"
  }
}

# =============================================================================
# ALERT POLICIES
# =============================================================================

# P0 — Choque que vale P0 (quedó detenido o dejó de reportar). Los demás van
# a `crash_por_revisar`.
resource "google_monitoring_alert_policy" "crash_event_p0" {
  display_name = "Crash event detectado (P0)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "CRITICAL"

  conditions {
    display_name = "any crash in 1min window"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.crash_events.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "Choque probable: el camión venía andando y quedó detenido o dejó de reportar. La patente, el IMEI, el valor del IO 247 y la clasificación van en las etiquetas de la métrica. El aviso al transportista ya se publicó. Investigación: docs/runbooks/oncall-telemetry-incidents.md#crash-event-p0"
    mime_type = "text/markdown"
  }
}

# Prioridad menor — el equipo marcó un choque pero el camión siguió su marcha
# o ya estaba detenido. Sin aviso al cliente.
resource "google_monitoring_alert_policy" "crash_por_revisar" {
  display_name = "Choque por revisar (sin aviso al cliente)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "WARNING"

  conditions {
    display_name = "choque por revisar en ventana de 1 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.crash_por_revisar.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  alert_strategy {
    auto_close = "3600s"
  }

  documentation {
    content   = "El equipo marcó un choque, pero el camión siguió su marcha o ya estaba detenido. No se avisó al transportista. La patente, el IMEI y el valor del IO 247 van en las etiquetas de la métrica. Revisar: docs/runbooks/oncall-telemetry-incidents.md#crash-event-p0"
    mime_type = "text/markdown"
  }
}

# Prioridad menor — equipo sin calibrar. La ventana de 23 h mantiene el
# incidente abierto por equipo (imei + patente) mientras haya habido un
# choque sin calibrar en ese lapso: a lo más un aviso cada 23 h por equipo.
resource "google_monitoring_alert_policy" "crash_equipo_sin_calibrar" {
  display_name = "Equipo Teltonika sin calibrar"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "WARNING"

  conditions {
    display_name = "choque reportado por equipo sin calibrar"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.crash_equipo_sin_calibrar.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "82800s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  alert_strategy {
    auto_close = "86400s"
  }

  documentation {
    content   = "Un equipo reportó un choque con el acelerómetro sin calibrar (IO 247 = 6); la patente y el IMEI van en las etiquetas de la métrica. Mientras no se calibre, sus avisos de choque son poco confiables. Pasos: docs/runbooks/oncall-telemetry-incidents.md#equipo-sin-calibrar"
    mime_type = "text/markdown"
  }
}

# P0 — Unplug detectado (cualquiera).
resource "google_monitoring_alert_policy" "unplug_event_p0" {
  display_name = "Unplug event detectado (P0)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "CRITICAL"

  conditions {
    display_name = "any unplug in 1min window"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.unplug_events.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "Device unplug — posible tamper. Investigación: docs/runbooks/oncall-telemetry-incidents.md#unplug-event"
    mime_type = "text/markdown"
  }
}

# P0 — GNSS Jamming critical.
resource "google_monitoring_alert_policy" "gnss_jamming_p0" {
  display_name = "GNSS Jamming critical (P0)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "CRITICAL"

  conditions {
    display_name = "bloqueo de gps confirmado en ventana de 1 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.gnss_jamming_critical_events.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "Bloqueo de GPS confirmado: el equipo lleva 5 minutos en crítico con el camión en operación, o dejó de reportar con el motor encendido. Probable intento de robo. La patente y el IMEI van en el log `bloqueo de gps clasificado`. El aviso al transportista se publica junto con ese log. Investigación: docs/runbooks/oncall-telemetry-incidents.md#gnss-jamming-critical-p0"
    mime_type = "text/markdown"
  }
}

# Prioridad menor — el equipo marcó un bloqueo crítico que terminó antes de
# 5 minutos o con el camión fuera de operación. Sin aviso al cliente.
resource "google_monitoring_alert_policy" "gnss_jamming_por_revisar" {
  display_name = "Bloqueo de GPS por revisar (sin aviso al cliente)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "WARNING"

  conditions {
    display_name = "bloqueo de gps por revisar en ventana de 1 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.gnss_jamming_por_revisar.name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  alert_strategy {
    auto_close = "3600s"
  }

  documentation {
    content   = "El equipo marcó un bloqueo de GPS crítico, pero terminó antes de 5 minutos o el camión no estaba en operación. No se avisó al transportista. La patente y el IMEI van en las etiquetas de la métrica. Revisar: docs/runbooks/oncall-telemetry-incidents.md#gnss-jamming-critical-p0"
    mime_type = "text/markdown"
  }
}

# P1 — Gateway parser errors sostenido > 5/min.
resource "google_monitoring_alert_policy" "parser_errors_p1" {
  display_name = "Gateway parser errors sustained > 5/min (P1)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "ERROR"

  conditions {
    display_name = "parser errors > 5 per minute over 5 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.parser_errors.name}\" AND resource.type=\"k8s_container\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 5

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_RATE"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "El gateway está rechazando packets con parser error. Posible cambio de protocolo del device o bug. Runbook: docs/runbooks/oncall-telemetry-incidents.md#parser-errors"
    mime_type = "text/markdown"
  }
}

# P2 — Pub/Sub backlog > 1000 mensajes en cualquier topic de telemetría.
resource "google_monitoring_alert_policy" "pubsub_backlog_p2" {
  display_name = "Pub/Sub telemetry topics backlog > 1000 (P2)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "WARNING"

  conditions {
    display_name = "telemetry topic backlog"
    condition_threshold {
      filter          = "resource.type=\"pubsub_subscription\" AND (resource.labels.subscription_id=\"telemetry-events-processor-sub\" OR resource.labels.subscription_id=\"crash-traces-processor-sub\") AND metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 1000

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "Backlog (conteo) en subscription telemetría. Señal SECUNDARIA: el conteo depende del volumen y de noche (fleet estacionado, poco tráfico) tarda horas en cruzar 1000 → enmascara un consumer caído. El detector PRIMARIO de consumer detenido es `telemetry_consumer_stalled_p1` (oldest_unacked_message_age). Ver runbook: docs/runbooks/oncall-telemetry-incidents.md#telemetry-consumer-stalled"
    mime_type = "text/markdown"
  }
}

# P1 — Consumer de telemetría DETENIDO (el modo de falla del incidente
# 2026-06-07: el telemetry-processor escaló a cero y dejó de consumir ~26h).
#
# Detector: `oldest_unacked_message_age` — la antigüedad del mensaje más viejo
# sin ack. Sube +60s/min apenas muere el consumer, INDEPENDIENTE del volumen, así
# que cruza el umbral incluso de madrugada con poco tráfico (a diferencia del
# conteo de backlog, que de noche tardó 14h en cruzar 1000).
#
# Evidencia (incidente real, verificada en vivo): durante el corte con el Cloud
# Run en CERO instancias, esta métrica subió linealmente 0.8h→25.6h (no se volvió
# sparse ni desapareció), y su baseline sano post-fix es 0s. Por eso es threshold
# positivo (GT 1800), no detección por ausencia. Umbral 30min + 5min sostenido →
# dispara a ~35min del inicio.
#
# Sólo `telemetry-events-processor-sub` (el stream de alto volumen, que es el
# incidente). NO incluye `crash-traces-processor-sub`: es bursty/raro y un único
# crash-trace lento (upload GCS + insert BQ con retries) podría envejecer >30min y
# flapear sin outage real. El stall del consumer de crash-traces ya está cubierto
# por `pubsub_dlq` (monitoring.tf) + `crash_trace_persistence_failures` (crash-traces.tf).
resource "google_monitoring_alert_policy" "telemetry_consumer_stalled_p1" {
  display_name = "Telemetry consumer stalled — oldest unacked > 30min (P1)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "ERROR"

  conditions {
    display_name = "oldest unacked message age > 30 min"
    condition_threshold {
      filter          = "resource.type=\"pubsub_subscription\" AND resource.labels.subscription_id=\"telemetry-events-processor-sub\" AND metric.type=\"pubsub.googleapis.com/subscription/oldest_unacked_message_age\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 1800 # 30 min

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_MAX"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "El telemetry-processor no está consumiendo Pub/Sub (mensajes envejeciendo sin ack). Causa típica: el Cloud Run escaló a cero (es un consumer PULL/StreamingPull — necesita min-instances>=1 + CPU always-on). Cubre 'consumer muerto', NO 'consumer vivo pero fallando el write' (ese es pubsub_dlq + crash_trace_persistence_failures). Runbook: docs/runbooks/oncall-telemetry-incidents.md#telemetry-consumer-stalled"
    mime_type = "text/markdown"
  }
}

# P1 — Gateway de telemetría CAÍDO (no hay capacidad de ingreso).
#
# Modo de falla complementario al consumer-stall: si el pod del gateway muere
# (crash, OOM, evicción sin reschedule, config error) o el cluster lo pierde, NO
# entra telemetría a Pub/Sub. El consumer-stall NO lo caza (sin mensajes nuevos,
# oldest_unacked se queda en 0), así que esta es la ÚNICA alerta de ese modo.
#
# Detector: liveness POSITIVO del pod vía `kubernetes.io/container/uptime`. Es una
# serie estable 24/7 que existe mientras el container corre y DESAPARECE si el pod
# muere — sin enmascaramiento nocturno (a diferencia de device_records, que cae a 0
# legítimamente con el fleet estacionado; los Network Pings 0xFF no cuentan como
# records). Verificado en vivo: serie continua, 0 huecos en 96h.
#
# `condition_absent` + agregación que COLAPSA pod_name (REDUCE_COUNT por
# cluster/namespace/container): así un rolling restart (pod_name nuevo) mantiene la
# serie presente y NO falsea; sólo dispara si NO hay ningún pod del gateway por
# `duration`. duration=600s (10min) > cualquier gap de restart normal (0 restarts
# en 96h observados); el consumer-stall (30min) queda como backstop.
#
# ⚠️ PENDIENTE VALIDACIÓN EMPÍRICA: una alerta por ausencia no se confía sin verla
# disparar. Validar con un stop controlado del gateway (~3min, los devices Teltonika
# buffean y reenvían → pérdida ≈0). Ver runbook §Telemetry ingress stopped y
# .specs/telemetry-gateway-liveness-alert.
resource "google_monitoring_alert_policy" "telemetry_gateway_down_p1" {
  display_name = "Telemetry gateway pod down — no ingress (P1)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "ERROR"

  conditions {
    display_name = "no gateway container reporting uptime > 10 min"
    condition_absent {
      filter   = "resource.type=\"k8s_container\" AND resource.labels.cluster_name=\"booster-ai-telemetry\" AND resource.labels.namespace_name=\"telemetry\" AND resource.labels.container_name=\"gateway\" AND metric.type=\"kubernetes.io/container/uptime\""
      duration = "600s"

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_MEAN"
        # Colapsar pod_name → "cuántos pods del gateway reportan". Sobrevive
        # rolling restarts (el pod nuevo entra al mismo grupo); ausente sólo
        # cuando NO hay ningún pod del gateway.
        cross_series_reducer = "REDUCE_COUNT"
        group_by_fields = [
          "resource.label.cluster_name",
          "resource.label.namespace_name",
          "resource.label.container_name",
        ]
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "El pod del gateway de telemetría no reporta hace >10min — no hay capacidad de ingreso (devices Teltonika no pueden conectar). Revisar pod (kubectl get pods -n telemetry), evicción/OOM, LB/DNS, cert TLS. Runbook: docs/runbooks/oncall-telemetry-incidents.md#telemetry-ingress-stopped"
    mime_type = "text/markdown"
  }
}

# =============================================================================
# DASHBOARD — Telemetría Overview
# =============================================================================
# Un solo dashboard combinando overview + operations. Cada widget muestra
# una métrica relevante. Los widgets de latency p99 quedan TODO hasta que
# instrumentemos OpenTelemetry en el gateway/processor.

resource "google_monitoring_dashboard" "telemetry_overview" {
  project = google_project.booster_ai.project_id

  # GCP normaliza/reordena el JSON del dashboard → diff perpetuo en cada plan
  # (#412). Ignorado para que el drift check no salga en rojo por ruido. Trade-off:
  # terraform deja de gestionar el contenido del dashboard (se edita en consola).
  lifecycle {
    ignore_changes = [dashboard_json]
  }

  dashboard_json = jsonencode({
    displayName = "Booster Telemetría — Overview + Operations"
    mosaicLayout = {
      columns = 12
      tiles = [
        {
          xPos   = 0
          yPos   = 0
          width  = 6
          height = 4
          widget = {
            title = "Records/min by IMEI"
            xyChart = {
              dataSets = [{
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.device_records_per_minute.name}\""
                    aggregation = {
                      alignmentPeriod    = "60s"
                      perSeriesAligner   = "ALIGN_RATE"
                      crossSeriesReducer = "REDUCE_SUM"
                      groupByFields      = ["metric.label.imei"]
                    }
                  }
                }
              }]
            }
          }
        },
        {
          xPos   = 6
          yPos   = 0
          width  = 6
          height = 4
          widget = {
            title = "Crash events (last 24h)"
            xyChart = {
              dataSets = [{
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.crash_events.name}\""
                    aggregation = {
                      alignmentPeriod    = "300s"
                      perSeriesAligner   = "ALIGN_RATE"
                      crossSeriesReducer = "REDUCE_SUM"
                    }
                  }
                }
              }]
            }
          }
        },
        {
          xPos   = 0
          yPos   = 4
          width  = 6
          height = 4
          widget = {
            title = "TCP connection resets"
            xyChart = {
              dataSets = [{
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.tcp_connection_resets.name}\""
                    aggregation = {
                      alignmentPeriod  = "60s"
                      perSeriesAligner = "ALIGN_RATE"
                    }
                  }
                }
              }]
            }
          }
        },
        {
          xPos   = 6
          yPos   = 4
          width  = 6
          height = 4
          widget = {
            title = "Parser errors"
            xyChart = {
              dataSets = [{
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.parser_errors.name}\""
                    aggregation = {
                      alignmentPeriod  = "60s"
                      perSeriesAligner = "ALIGN_RATE"
                    }
                  }
                }
              }]
            }
          }
        },
        {
          xPos   = 0
          yPos   = 8
          width  = 12
          height = 4
          widget = {
            title = "Pub/Sub telemetry subscription backlog"
            xyChart = {
              dataSets = [{
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "resource.type=\"pubsub_subscription\" AND (resource.labels.subscription_id=\"telemetry-events-processor-sub\" OR resource.labels.subscription_id=\"crash-traces-processor-sub\") AND metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\""
                    aggregation = {
                      alignmentPeriod    = "60s"
                      perSeriesAligner   = "ALIGN_MEAN"
                      crossSeriesReducer = "REDUCE_SUM"
                      groupByFields      = ["resource.label.subscription_id"]
                    }
                  }
                }
              }]
            }
          }
        }
      ]
    }
  })
}

# ──────────────────────────────────────────────────────────────────────────
# P1-A (audit 2026-06-14) — Backlog/stall de las 4 subscriptions Wave 2.
#
# Contexto (P0-G): notification-service, matching-engine y trip-state-machine
# son hoy servicios skeleton; sus subscriptions Wave 2 están creadas y
# acumulan mensajes sin consumidor. `oldest_unacked_message_age` es el detector
# PRIMARIO de "consumer detenido": sube +60s/min apenas el consumer deja de
# ack-ear, INDEPENDIENTE del volumen (a diferencia del conteo de backlog, que
# de noche tarda horas en cruzar un umbral y enmascara un consumer caído).
# Mismo patrón que `telemetry_consumer_stalled_p1`.
#
# Sin estas alertas, un consumer caído (o el skeleton que nunca consume) pasa
# desapercibido hasta que los mensajes mueren por retención (hasta 7 días en
# safety-p0). Umbrales diferenciados por criticidad del stream.
#
# NOTA safety-p0: la DETECCIÓN del evento panic (crash/unplug/jamming) ya la
# cubren crash_event_p0 / unplug_event_p0 / gnss_jamming_p0. Esta alerta es
# complementaria: detecta que el FAN-OUT al transportista (SMS/push/WhatsApp)
# no se está entregando.
locals {
  wave2_stall_alerts = {
    safety_p0 = {
      subscription_id = "telemetry-events-safety-p0-notification-sub"
      threshold_s     = 600 # 10 min — fan-out de eventos panic, debe ackear en <30s
      severity        = "CRITICAL"
      # El consumer del safety fan-out es el endpoint OIDC en apps/api (PUSH
      # subscription), NO notification-service (skeleton). Ver messaging.tf
      # `telemetry_events_safety_p0_notification` + spec safety-event-fanout.
      # On-call debe mirar apps/api / la PUSH subscription, no el skeleton.
      consumer = "apps/api · POST /internal/safety-events (PUSH)"
      detail   = "El fan-out de eventos panic (crash/unplug/jamming) al transportista (SMS/push/WhatsApp) está detenido. La detección del evento en sí ya la cubre crash_event_p0/unplug_event_p0/gnss_jamming_p0; esta alerta es que la NOTIFICACIÓN no se entrega."
    }
    security_p1 = {
      subscription_id = "telemetry-events-security-p1-notification-sub"
      threshold_s     = 1800 # 30 min
      severity        = "ERROR"
      consumer        = "notification-service"
      detail          = "El consumer de eventos de seguridad P1 no está ackeando."
    }
    eco_score = {
      subscription_id = "telemetry-events-eco-score-matching-sub"
      threshold_s     = 3600 # 1 h — agregación batch, ack relajado (120s), retención 1 día
      severity        = "WARNING"
      consumer        = "matching-engine"
      detail          = "El consumer de eco-score (agregación batch para matching) no está ackeando."
    }
    trip_transitions = {
      subscription_id = "telemetry-events-trip-transitions-sub"
      threshold_s     = 1800 # 30 min
      severity        = "ERROR"
      consumer        = "trip-state-machine"
      detail          = "El consumer de trip-transitions no está ackeando."
    }
    # Auditoría de costos 2026-10-21: notification-service queda en 0
    # instancias con los flags NOTIFICATIONS_* apagados (compute.tf). Si un flag
    # se prende por fuera de Terraform, el api publica y nadie consume: la DLQ
    # no se llena (no hay intentos) y los WhatsApp, también los de safety P0,
    # vencen a las 24 h sin aviso. Con los flags apagados no hay mensajes y
    # esta alerta no suena.
    notification_events = {
      subscription_id = "notification-events-sub"
      threshold_s     = 600 # 10 min — el consumidor ackea en segundos; los reintentos a Twilio terminan en la DLQ antes
      severity        = "CRITICAL"
      consumer        = "notification-service"
      detail          = "Los WhatsApp que el api publica en notification-events no se están entregando. Lo primero: ¿notification-service tiene instancias? Con un flag NOTIFICATIONS_* encendido debe tener min_instances=1; si el flag se prendió por fuera de Terraform, aplicar los flags con terraform apply (docs/runbooks/service-notification-service.md)."
    }
  }
}

resource "google_monitoring_alert_policy" "wave2_consumer_stalled" {
  for_each = local.wave2_stall_alerts

  display_name = "Wave2 ${each.key} consumer stalled — oldest unacked > ${floor(each.value.threshold_s / 60)}min (${each.value.severity})"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = each.value.severity

  conditions {
    display_name = "oldest unacked message age > ${floor(each.value.threshold_s / 60)} min"
    condition_threshold {
      filter          = "resource.type=\"pubsub_subscription\" AND resource.labels.subscription_id=\"${each.value.subscription_id}\" AND metric.type=\"pubsub.googleapis.com/subscription/oldest_unacked_message_age\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.threshold_s

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_MAX"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "${each.value.detail} Consumer: ${each.value.consumer} (subscription ${each.value.subscription_id}). oldest_unacked_message_age sube +60s/min al morir el consumer, independiente del volumen. Mismo patrón que telemetry_consumer_stalled_p1. Contexto: audit 2026-06-14 P0-G/P1-A (servicios Wave 2 skeleton). Runbook: docs/runbooks/oncall-telemetry-incidents.md#telemetry-consumer-stalled"
    mime_type = "text/markdown"
  }
}

# ──────────────────────────────────────────────────────────────────────────
# P1-L (audit 2026-06-14) — Observabilidad de la barrera DoS del gateway.
#
# El rate limiting del open enrollment (PR #489) rechaza conexiones/enrollments
# en memoria. Sin observabilidad, un rechazo es INVISIBLE: o un atacante floodea
# sin que nadie se entere, o el limiter está mal calibrado y descarta devices
# legítimos en silencio (no aparecen en el panel) → el primer síntoma sería una
# llamada del instalador, no una alerta. Review SRE pre-merge de #489 (P1-A).
#
# El gateway no tiene MeterProvider OTel (otel-bootstrap solo cablea tracing →
# un counter OTel iría al no-op provider y nunca llegaría a Cloud Monitoring).
# Se usa el patrón log-from-metric del resto de este archivo: los logs WARN ya
# llevan los campos (imei/sourceIp). Literales de `message` = CONTRATO con
# apps/telemetry-tcp-gateway/src/{imei-auth,main}.ts. ⚠️ messageKey='message'.
# =============================================================================

# Enrollments rechazados por rate limit — el IMEI desconocido se descartó SIN
# escribir en dispositivos_pendientes. Con flota real (10 Teltonika << 30/60s),
# un rechazo sostenido = flood de IMEIs falsos O un burst de instalación anómalo
# que está tirando devices legítimos. En ambos casos el operador debe mirar.
resource "google_logging_metric" "gateway_enrollment_rate_limited" {
  name    = "telemetry/gateway_enrollment_rate_limited"
  project = google_project.booster_ai.project_id

  description = "Enrollments de IMEI desconocido descartados por rate limit (P1-L). >0 sostenido → flood o limiter mal calibrado tirando devices legítimos."

  filter = <<-EOT
    resource.type="k8s_container"
    resource.labels.container_name="gateway"
    severity>=WARNING
    jsonPayload.message=~"enrollment rate limit excedido"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Gateway enrollment rate-limited"
    labels {
      key         = "source_ip"
      value_type  = "STRING"
      description = "IP origen del enrollment rechazado (externalTrafficPolicy: Local preserva la IP cliente)"
    }
  }

  label_extractors = {
    "source_ip" = "EXTRACT(jsonPayload.sourceIp)"
  }
}

# Conexiones TCP rechazadas por el cap concurrente — el pod alcanzó
# MAX_CONCURRENT_CONNECTIONS y destruyó la conexión sin tocar DB/buffers. En
# pre-comercial (10 devices, cap 5000) esto es altamente anómalo: señala un
# flood de conexiones o un cap mal calibrado (demasiado bajo).
resource "google_logging_metric" "gateway_connection_cap_reached" {
  name    = "telemetry/gateway_connection_cap_reached"
  project = google_project.booster_ai.project_id

  description = "Conexiones TCP rechazadas por el cap concurrente del pod (P1-L). >0 → flood de conexiones o cap mal calibrado."

  filter = <<-EOT
    resource.type="k8s_container"
    resource.labels.container_name="gateway"
    severity>=WARNING
    jsonPayload.message=~"cap de conexiones concurrentes alcanzado"
  EOT

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Gateway connection cap reached"
    labels {
      key         = "source_ip"
      value_type  = "STRING"
      description = "IP origen de la conexión rechazada"
    }
  }

  label_extractors = {
    "source_ip" = "EXTRACT(jsonPayload.sourceIp)"
  }
}

# P1 — Enrollment rate limit activo sostenido. threshold 0 + duration 300s con
# ALIGN_DELTA: dispara solo si hay rechazos sostenidos por 5min (filtra un
# rechazo aislado). Severidad ERROR: puede estar tirando devices legítimos.
resource "google_monitoring_alert_policy" "gateway_enrollment_rate_limited_p1" {
  display_name = "Gateway enrollment rate-limited sostenido (P1)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "ERROR"

  conditions {
    display_name = "enrollment rejections sustained > 5 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.gateway_enrollment_rate_limited.name}\" AND resource.type=\"k8s_container\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "El gateway está rechazando enrollments de IMEI nuevos (rate limit P1-L). Con la flota piloto (<<30/60s) esto NO debería pasar: o es un flood de IMEIs falsos, o el limiter está descartando devices legítimos en una instalación (no aparecen en panel). Revisar source_ip de la métrica: una sola IP → flood; muchas → revisar si hay una instalación masiva legítima y subir ENROLLMENT_RATE_MAX. Runbook: docs/runbooks/oncall-telemetry-incidents.md"
    mime_type = "text/markdown"
  }
}

# P2 — Cap de conexiones concurrentes alcanzado. Anómalo en pre-comercial.
resource "google_monitoring_alert_policy" "gateway_connection_cap_reached_p2" {
  display_name = "Gateway connection cap alcanzado (P2)"
  project      = google_project.booster_ai.project_id
  combiner     = "OR"
  severity     = "WARNING"

  conditions {
    display_name = "connection cap rejections sustained > 5 min"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.gateway_connection_cap_reached.name}\" AND resource.type=\"k8s_container\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = local.alert_channel_ids

  documentation {
    content   = "El pod del gateway está rechazando conexiones TCP por alcanzar MAX_CONCURRENT_CONNECTIONS (cap 5000). Con 10 devices piloto esto es altamente anómalo: flood de conexiones (revisar source_ip) o cap mal calibrado. Si es flota real creciendo, evaluar subir el cap (ojo presupuesto memoria 1Gi ≈ ~5000 conns) o escalar pods (HPA max 20). Runbook: docs/runbooks/oncall-telemetry-incidents.md"
    mime_type = "text/markdown"
  }
}
