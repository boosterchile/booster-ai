#!/usr/bin/env bash
# Sonda del canary del api como Cloud Run Job efímero (paso canary-sleep de
# cloudbuild.production.yaml). Reemplaza al Job del clúster GKE
# booster-ai-telemetry, que se retira (.specs/gateway-teltonika-vm).
#
# Uso: canary_probe_cloud_run.sh <manifiesto.json> <job> <region> <limite_epoch> <log_out>
#
# El manifiesto lo escribe canary_synthetic_probe.py --cloud-run-manifest-out:
# Direct VPC egress (all-traffic) en booster-ai-private, imagen del api por
# digest, cuenta canary-probe sin roles.
#
# Salida:
#   exit 0 y en la última línea de stdout el estado (completo, fallido,
#     ausente o pendiente): el Job corrió; su log queda en <log_out> en el
#     formato que lee canary_synthetic_probe.py --aplicar-log-job.
#   exit 3 y "no_creado": no se pudo crear o lanzar el Job (por ejemplo,
#     antes del terraform apply que crea la cuenta canary-probe). El caller
#     usa el Job de GKE mientras el clúster exista.
#
# Variables opcionales: CANARY_CR_POLL (s entre lecturas, 5),
# CANARY_CR_LOGS_TIMEOUT (s para que aparezca el resumen en Logging, 120).
set -uo pipefail

if [ "$#" -ne 5 ]; then
  echo "uso: $0 <manifiesto.json> <job> <region> <limite_epoch> <log_out>" >&2
  exit 2
fi

MANIFEST=$1
JOB=$2
REGION=$3
LIMITE=$4
LOG_OUT=$5
POLL=${CANARY_CR_POLL:-5}
LOGS_TIMEOUT=${CANARY_CR_LOGS_TIMEOUT:-120}
DIR=$(cd "$(dirname "$0")" && pwd)
PROBE="$DIR/canary_synthetic_probe.py"

: > "$LOG_OUT"

borrar_job() {
  timeout -k 5 60 gcloud run jobs delete "$JOB" --region="$REGION" --quiet >/dev/null 2>&1 || true
}

if ! timeout -k 5 90 gcloud run jobs replace "$MANIFEST" --region="$REGION" --quiet >/tmp/canary-cr-replace.log 2>&1; then
  echo "canary-probe(cloud-run): no se pudo crear el job $JOB" >&2
  tail -n 5 /tmp/canary-cr-replace.log >&2 || true
  echo no_creado
  exit 3
fi

EXEC=$(timeout -k 5 60 gcloud run jobs execute "$JOB" --region="$REGION" --async --format='value(metadata.name)' 2>/tmp/canary-cr-exec.log || true)
if [ -z "$EXEC" ]; then
  EXEC=$(timeout -k 5 30 gcloud run jobs executions list --job="$JOB" --region="$REGION" --limit=1 --format='value(metadata.name)' 2>/dev/null || true)
fi
if [ -z "$EXEC" ]; then
  echo "canary-probe(cloud-run): no se pudo lanzar el job $JOB" >&2
  tail -n 5 /tmp/canary-cr-exec.log >&2 || true
  borrar_job
  echo no_creado
  exit 3
fi
echo "canary-probe(cloud-run): job=$JOB ejecución=$EXEC" >&2

TERMINAL=pendiente
while [ "$(date +%s)" -lt "$LIMITE" ]; do
  if JSON=$(timeout -k 5 30 gcloud run jobs executions describe "$EXEC" --region="$REGION" --format=json 2>/tmp/canary-cr-get.err); then
    TERMINAL=$(printf '%s' "$JSON" | python3 "$PROBE" --estado-ejecucion)
  elif grep -qE 'NOT_FOUND|could not be found' /tmp/canary-cr-get.err; then
    TERMINAL=ausente
  else
    TERMINAL=pendiente
    echo "canary-probe(cloud-run): no se pudo leer la ejecución, reintento" >&2
  fi
  case "$TERMINAL" in
    completo | fallido | ausente) break ;;
  esac
  sleep "$POLL"
done

# Cloud Logging tarda unos segundos en tener las líneas: se espera el resumen.
FILTRO="resource.type=\"cloud_run_job\" AND resource.labels.job_name=\"$JOB\" AND labels.\"run.googleapis.com/execution_name\"=\"$EXEC\""
FIN_LOGS=$(( $(date +%s) + LOGS_TIMEOUT ))
while :; do
  if timeout -k 5 30 gcloud logging read "$FILTRO" --order=asc --limit=1000 --freshness=1d --format=json 2>/dev/null \
    | python3 "$PROBE" --lineas-logging > "$LOG_OUT.tmp"; then
    mv "$LOG_OUT.tmp" "$LOG_OUT"
  fi
  if grep -q '"resumen"' "$LOG_OUT" 2>/dev/null; then
    break
  fi
  if [ "$(date +%s)" -ge "$FIN_LOGS" ]; then
    echo "canary-probe(cloud-run): sin resumen en Logging tras ${LOGS_TIMEOUT}s" >&2
    break
  fi
  sleep "$POLL"
done

borrar_job
echo "$TERMINAL"
exit 0
