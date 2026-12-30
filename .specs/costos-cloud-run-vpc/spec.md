# Cloud Run: Direct VPC egress en vez del Serverless VPC connector

Estado: propuesta (PR abierto, sin merge). PO: Felipe Vicencio. Fecha: 2026-12-29.

## Problema

`google_vpc_access_connector.serverless` corre con `min_instances = 2` (e2-micro) 24/7
solo para que 5 servicios de Cloud Run lleguen a Cloud SQL privada y Redis.
Direct VPC egress no cobra instancias: solo el tráfico de red.

## Cambio (fase 1 de 2)

- Módulo `cloud-run-service`: variables `vpc_network`, `vpc_subnetwork`,
  `vpc_network_tags`; con `vpc_subnetwork` el bloque `vpc_access` usa
  `network_interfaces` y no el connector.
- `compute.tf`: api, matching-engine, telemetry-processor, whatsapp-bot y
  document-service salen por `booster-ai-private` (10.10.0.0/20, Private Google Access
  ya activo). Egress sigue en `PRIVATE_RANGES_ONLY`.
- El connector **no se borra** en esta fase (ver data.tf).

## Fase 2 (otro PR)

Borrar `google_vpc_access_connector.serverless` cuando el api sirva el 100 % desde una
revisión con Direct VPC (el primer release después del apply de la fase 1).

## Fuera

- telemetry-processor y notification-service siguen con CPU siempre asignada
  (StreamingPull). Motivo y estimación en el PR.

## Criterios de aceptación

- `terraform plan` de prod: update in-place de los 5 `google_cloud_run_v2_service`
  (`vpc_access`: connector → network_interfaces), sin destroy del connector.
- Tras el apply: `/ready` del api y del bot en verde, `telemetry_consumer_stalled_p1`
  sin disparar, puntos nuevos en `telemetria_puntos`.
- Tras el siguiente release: la revisión con 100 % del api tiene
  `vpcAccess.networkInterfaces`.
