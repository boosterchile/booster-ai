# Gateway Teltonika: de GKE Autopilot a una VM de Compute Engine

Estado: propuesta (PR en borrador). PO: Felipe Vicencio. Fecha: 2026-12-30.

## Problema

El gateway TCP Teltonika (`apps/telemetry-tcp-gateway`, 5027 plano y 5061 TLS) es la
única carga del clúster GKE Autopilot `booster-ai-telemetry`. Para 1 pod de 0,5 vCPU y
1 GiB (≤10 equipos) se pagan además cert-manager, el agente de Datadog, el NAT de los
nodos y la operación del clúster. Requisito del PO: **no se puede perder telemetría**.

## Por qué no se pierde telemetría

1. El gateway responde el ACK al equipo solo después de que Pub/Sub confirmó cada
   registro (`connection-handler.ts`: `await Promise.all(publishes)` y recién entonces
   `encodeAvlAck`). Lo que no tiene ACK queda guardado en el Teltonika y se reenvía al
   reconectar.
2. Al apagarse, el gateway deja de aceptar y drena las conexiones en quiescencia
   (`drain.ts`, 40 s) antes de cerrar el pool y hacer flush de Pub/Sub.
3. Las dos copias (GKE y VM) publican al mismo topic `telemetry-events` (y
   `crash-traces`). No importa a cuál llega un equipo.
4. El corte es por DNS: GKE sigue sirviendo mientras haya equipos conectados a él.

## Diseño

- **VM**: MIG regional `telemetry-gateway` de 1 instancia, COS (`cos-stable`), sin IP
  pública, CMEK en el disco, Shielded VM, OS Login. `cloud-init` arranca el mismo
  contenedor que corría en GKE (`--network host`, `--read-only`, usuario 10001,
  `--memory 1g`, `docker stop -t 50`).
- **Tamaño: e2-small** (2 vCPU compartidas, 2 GB). El pod pedía y tenía como límite
  0,5 vCPU y 1 GiB; el contenedor mantiene el tope de 1 GiB porque
  `MAX_CONCURRENT_CONNECTIONS=5000` está calibrado contra ese tope (comentario del
  manifiesto). Quedan ~1 GB para COS, docker y certbot. e2-micro (1 GB en total) no
  cabe sin bajar el tope y el cap de conexiones; el repo no tiene una medición de uso
  real del gateway que lo respalde. Revisar con 2 semanas de datos de la VM.
- **Red**: Network LB externo passthrough (backend service regional, health check
  TCP 5027) con **una** forwarding rule para 5027 y 5061 en una IP estática nueva
  (`booster-telemetry-vm-ip`). Cloud NAT existente para salir a internet.
- **Deploy** (`vm-deploy` en `cloudbuild.production.yaml`,
  `scripts/deploy/deploy_gateway_vm.sh`): mueve el tag `vm-prod` al digest del
  commit, rolling replace con `max-surge 3 / max-unavailable 0`, espera estable y
  verifica guest attributes (`gateway/image-digest`, `gateway/health`) y el backend
  en HEALTHY. Si falla, vuelve `vm-prod` al digest anterior y el build queda rojo.
  Antes del `apply` el MIG no existe y el paso se omite. `vm-prod` queda protegido en
  la limpieza de Artifact Registry.
- **TLS**: Let's Encrypt por DNS-01 (certbot `dns-google`, imagen fijada por digest)
  con la cuenta de la VM y roles a medida (editar registros de la zona, listar
  zonas). El certificado se guarda en el secreto `telemetry-tls-cert` y lo comparten
  todas las VM (Let's Encrypt limita 5 emisiones iguales por semana). Renovación
  diaria si quedan < 30 días; reinicio con drenaje.
- **DNS**: `telemetry_dns_target` (`gke` | `vm`) elige la IP de `telemetry` y
  `telemetry-tls`. `telemetry_dns_ttl` 300 s (antes 3600 en `telemetry`).
- **Sonda del canary**: Cloud Run Job efímero (`canary_probe_cloud_run.sh`) con Direct
  VPC egress en `booster-ai-private`, cuenta `canary-probe` sin roles, conectado a
  `private.googleapis.com` con el host del tag en SNI/Host (lo que hacía `hostAliases`
  en el pod). Si no se puede crear (antes del `apply`), se usa el Job de GKE.
- **gke-deploy**: igual, pero se omite si el clúster ya no existe.
- **Observabilidad**: las 5 métricas de log del gateway, Error Reporting y sus alertas
  aceptan también `gce_instance` / `cos_containers`. Dos uptime checks TCP (5027 y
  5061) a la IP nueva, cubiertos por la alerta general `uptime_failures`. Exclusión de
  logs de los health checks.

## Archivos

`infrastructure/telemetry-gateway-vm.tf` (nuevo, IAM y firewall: protegido),
`infrastructure/telemetry-gateway-vm/cloud-init.yaml.tftpl`, `variables.tf`,
`networking.tf`, `wave-3-tls.tf`, `storage.tf`, `telemetry-monitoring.tf`,
`error-reporting.tf`, `cloudbuild.production.yaml`, `scripts/deploy/*`.

## Fuera de esta PR

- Borrar el clúster, sus 2 IP, cert-manager, Datadog, `roles/container.developer` de
  `github-deployer`, la alerta `telemetry_gateway_down_p1` y el SLO sobre la IP vieja:
  PR posterior, después de validar (paso 7 del corte). Las 2 IP viejas hay que
  liberarlas en esa PR: reservadas y sin usar se cobran.
- `telemetry-processor`, Cloud SQL, Redis y el LB HTTPS / Cloud Armor: sin cambios.

## Plan de corte

Ningún workflow aplica Terraform: cada `apply` lo corre el PO a mano, con `plan` antes.

0. **Merge de esta PR.** No cambia nada en GCP. El próximo release: `vm-deploy` se
   omite (no hay MIG) y la sonda usa el Job de GKE.
1. **Apply 1** (`telemetry_dns_target = "gke"`, default). `terraform plan` debe mostrar
   solo creaciones (SA, roles, secreto, IP, firewall, plantilla, MIG, health checks,
   backend, forwarding rule, Cloud Run SA, uptime checks, exclusión), updates in-place
   de las métricas y alertas de log, del TTL de `telemetry` (3600 → 300) y de la
   política de Artifact Registry. **Ningún destroy.** GKE sigue sirviendo todo.
2. **Primera imagen**: sin `vm-prod` todavía, la VM arranca con `latest` (guest
   attribute `gateway/image-source=latest`). El siguiente release fija `vm-prod` al
   commit y reemplaza la VM.
3. **Validar la VM sin equipos** (DNS todavía en GKE):
   - `gcloud compute instances get-guest-attributes <vm> --zone <z> --query-path=gateway/`
     → `health=ok`, `tls=habilitado`, `cert-days` ≥ 30.
   - `nc -vz <ip_vm> 5027` y
     `openssl s_client -connect <ip_vm>:5061 -servername telemetry-tls.boosterchile.com`
     (cadena Let's Encrypt válida).
   - Backend HEALTHY: `gcloud compute backend-services get-health telemetry-gateway --region southamerica-west1`.
   - Logs: `resource.type="gce_instance" AND log_id("cos_containers")` muestra los logs
     JSON del gateway con `jsonPayload.message` y `severity`.
   - Con un equipo de laboratorio apuntado a la IP de la VM (SMS `setparam 2004:<ip_vm>`):
     aparece `avl packet procesado` en la VM y puntos nuevos en `telemetria_puntos`
     para ese IMEI. `scripts/smoke-test.ts` con `GATEWAY_HOST=<ip_vm>` también sirve,
     pero deja su IMEI de prueba en `dispositivos_pendientes` de prod.
4. **Esperar 1 h** desde el apply 1 para que venza el TTL viejo de 3600 s.
5. **Apply 2: corte** (`telemetry_dns_target = "vm"`). Los equipos siguen conectados a
   GKE hasta que su conexión se corta (idle 300 s, red móvil o un deploy). Para moverlos
   sin esperar: `kubectl rollout restart deployment/telemetry-tcp-gateway -n telemetry`
   (drena; los equipos reconectan, resuelven el DNS nuevo y reenvían lo pendiente).
6. **Validar el corte (24–48 h)**:
   - Cada IMEI activo aparece en `avl packet procesado` de `gce_instance` y deja de
     aparecer en `k8s_container`.
   - `telemetry/device_records_per_minute` sin huecos por IMEI fuera de lo normal;
     `telemetry_consumer_stalled_p1` y la DLQ sin disparar.
   - En `telemetria_puntos`, el último punto por vehículo es reciente y no hay hueco
     mayor al habitual alrededor del corte.
   - GKE: 0 conexiones nuevas en 24 h (`conexión cerrada` / `avl packet procesado` en
     `k8s_container`).
7. **PR posterior**: borrar el clúster y lo listado en «Fuera».

## Rollback

- Antes del paso 5: nada que revertir para los equipos; la VM se puede dejar o borrar.
- Después del paso 5: `telemetry_dns_target = "gke"` y `apply` (TTL 300 s). Esperar
  5 min y reiniciar el contenedor de la VM o hacer `rolling-action replace` del MIG
  para que los equipos reconecten a GKE. Lo que no tenga ACK se reenvía.
- Imagen mala en la VM: `vm-deploy` vuelve solo a la anterior; a mano, mover `vm-prod`
  al digest anterior y `rolling-action replace`.

## Criterios de aceptación

- Dado el repo, cuando corre CI, entonces `Terraform fmt` y `Deploy scripts
  (unittest)` pasan (`python3 -m unittest discover -s scripts/deploy -p '*_test.py'`).
- Dado el `plan` del apply 1, entonces 0 destroy y 0 replace de recursos existentes.
- Dado el paso 3, entonces la VM publica en `telemetry-events` y el punto llega a
  `telemetria_puntos`.
- Dado el paso 6, entonces ningún IMEI activo pierde puntos (comparar conteo por hora
  contra la semana anterior).

## Riesgos

- **DNS en la VM**: la cuenta de la VM puede editar registros de la zona principal
  (certbot). Antes estaba en un pod aparte (cert-manager). Mitigación posible: mover la
  renovación a un Cloud Run Job con su propia cuenta.
- **Logs**: si el fluent-bit de COS no deja el JSON en `jsonPayload`, las métricas de
  log no ven la VM. Se valida en el paso 3, antes del corte.
- **Deploy**: si la VM nueva tarda más de 180 s en quedar sana, `vm-deploy` hace
  rollback y el build queda rojo aunque la VM vieja siga sirviendo. Margen del
  timeout global del build: de 480 a 240 s.
- **Equipos con IP fija** en vez de DNS: no se mueven con el cambio de DNS. La
  configuración documentada usa los nombres (`docs/qa/runbook-instalacion-telemetria.md`).
