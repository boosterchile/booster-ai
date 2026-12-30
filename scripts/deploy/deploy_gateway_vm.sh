#!/usr/bin/env bash
# Deploy del gateway Teltonika en Compute Engine (paso vm-deploy de
# cloudbuild.production.yaml; infraestructura en
# infrastructure/telemetry-gateway-vm.tf).
#
# Uso: deploy_gateway_vm.sh <registry> <commit_sha> <region> [mig]
#
#   1. Si el MIG todavía no existe (antes del terraform apply) o la cuenta no
#      lo puede leer aún, sale 0 sin tocar nada: el gateway sigue en GKE.
#   2. Mueve el tag vm-prod a la imagen del commit (por digest).
#   3. Rolling replace con surge: la VM nueva arranca con vm-prod, pasa el
#      health check y recién entonces se borra la anterior (max-unavailable 0).
#   4. Verifica cada VM del MIG: guest attribute gateway/image-digest igual al
#      digest pedido y gateway/health=ok; y el backend del LB en HEALTHY.
#   5. Si la verificación falla, devuelve vm-prod al digest anterior, lanza
#      otro replace (sin esperarlo) y sale 1 (el build queda en rojo).
#
# Variables opcionales: VM_DEPLOY_TIMEOUT (s de espera y de verificación, 600),
# VM_DEPLOY_POLL (s entre lecturas, 10).
set -euo pipefail

if [ "$#" -lt 3 ]; then
  echo "uso: $0 <registry> <commit_sha> <region> [mig]" >&2
  exit 2
fi

REGISTRY=$1
SHA=$2
REGION=$3
MIG=${4:-telemetry-gateway}
IMAGE="$REGISTRY/telemetry-tcp-gateway"
TAG_VM=vm-prod
TIMEOUT=${VM_DEPLOY_TIMEOUT:-600}
POLL=${VM_DEPLOY_POLL:-10}

log() { echo "vm-deploy: $*"; }

if ! OUT=$(gcloud compute instance-groups managed describe "$MIG" --region="$REGION" --format='value(name)' 2>&1); then
  if printf '%s' "$OUT" | grep -qE 'NOT_FOUND|was not found|PERMISSION_DENIED|Required .compute\.instanceGroupManagers\.get'; then
    log "el MIG $MIG no existe o github-deployer aún no lo puede leer (antes del terraform apply). Se omite; el gateway sigue en GKE."
    exit 0
  fi
  printf '%s\n' "$OUT" >&2
  log "no se pudo leer el MIG $MIG"
  exit 1
fi

DIGEST=$(gcloud artifacts docker images describe "$IMAGE:$SHA" --format='value(image_summary.digest)')
if [ -z "$DIGEST" ]; then
  log "sin digest para $IMAGE:$SHA"
  exit 1
fi
PREV=$(gcloud artifacts docker images describe "$IMAGE:$TAG_VM" --format='value(image_summary.digest)' 2>/dev/null || true)
log "imagen $IMAGE@$DIGEST (vm-prod antes: ${PREV:-ninguna})"

# Lee los guest attributes gateway/* de una VM y responde 0 si ya corre el
# digest pedido y está sana.
vm_ok() {
  local name=$1 zone=$2 want=$3 attrs image health
  attrs=$(gcloud compute instances get-guest-attributes "$name" --zone="$zone" \
    --query-path=gateway/ --format='value(key,value)' 2>/dev/null || true)
  image=$(printf '%s\n' "$attrs" | awk -F'\t' '$1 == "image-digest" {print $2}')
  health=$(printf '%s\n' "$attrs" | awk -F'\t' '$1 == "health" {print $2}')
  log "$name ($zone): image-digest=${image:-?} health=${health:-?}"
  [ "$image" = "$want" ] && [ "$health" = "ok" ]
}

# Todas las VM del MIG con el digest pedido y sanas, y el backend HEALTHY.
verificar() {
  local want=$1 deadline urls url name zone todas estados
  deadline=$(( $(date +%s) + TIMEOUT ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    urls=$(gcloud compute instance-groups managed list-instances "$MIG" --region="$REGION" --format='value(instance)' || true)
    todas=1
    if [ -z "$urls" ]; then
      todas=0
    fi
    for url in $urls; do
      name=${url##*/}
      zone=$(printf '%s' "$url" | sed -n 's#.*/zones/\([^/]*\)/instances/.*#\1#p')
      if ! vm_ok "$name" "$zone" "$want"; then
        todas=0
      fi
    done
    if [ "$todas" = 1 ]; then
      estados=$(gcloud compute backend-services get-health "$MIG" --region="$REGION" \
        --format='value(status.healthStatus[].healthState)' 2>/dev/null | tr ';,' '\n\n' | sed '/^$/d' || true)
      if [ -n "$estados" ] && ! printf '%s\n' "$estados" | grep -qv '^HEALTHY$'; then
        log "backend HEALTHY: $(printf '%s' "$estados" | tr '\n' ' ')"
        return 0
      fi
      log "backend todavía no HEALTHY: $(printf '%s' "$estados" | tr '\n' ' ')"
    fi
    sleep "$POLL"
  done
  return 1
}

# Se llama dentro de `if`, donde bash no aplica `set -e`: cada paso corta
# con return explícito.
desplegar() {
  local digest=$1
  gcloud artifacts docker tags add "$IMAGE@$digest" "$IMAGE:$TAG_VM" --quiet || return 1
  gcloud compute instance-groups managed rolling-action replace "$MIG" --region="$REGION" \
    --max-surge=3 --max-unavailable=0 --quiet || return 1
  gcloud compute instance-groups managed wait-until "$MIG" --region="$REGION" --stable --timeout="$TIMEOUT" || return 1
  verificar "$digest"
}

if desplegar "$DIGEST"; then
  log "listo: $MIG corre $IMAGE@$DIGEST"
  exit 0
fi

log "la VM nueva no quedó sana con $DIGEST en ${TIMEOUT}s"
if [ -n "$PREV" ] && [ "$PREV" != "$DIGEST" ]; then
  # Sin esperar: el tope del paso cabe en la cuenta del timeout global. Con
  # max-unavailable 0 el MIG no saca la VM que sirve hasta tener otra sana.
  log "rollback: vm-prod vuelve a $PREV y se lanza otro rolling replace"
  if gcloud artifacts docker tags add "$IMAGE@$PREV" "$IMAGE:$TAG_VM" --quiet \
    && gcloud compute instance-groups managed rolling-action replace "$MIG" --region="$REGION" \
      --max-surge=3 --max-unavailable=0 --quiet; then
    log "rollback lanzado; el build falla para que se revise $DIGEST"
  else
    log "ERROR: no se pudo lanzar el rollback a $PREV. Revisar el MIG $MIG a mano."
  fi
else
  log "sin versión anterior distinta para volver; revisar el MIG $MIG a mano"
fi
exit 1
