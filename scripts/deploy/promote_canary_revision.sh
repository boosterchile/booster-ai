#!/usr/bin/env bash
# Promueve a 100% la revisión del canary que `canary-verify` midió, por nombre.
#
# Por qué existe: `deploy-api` promovía con `update-traffic --to-latest`.
# «latest» es la última revisión lista según Cloud Run, y no tiene por qué ser
# la que se midió: un `terraform apply` sobre el api durante la ventana crea
# otra revisión, y esa se habría llevado el 100% sin pasar por el canary.
#
# Recibe la revisión que `deploy-canary` creó y etiquetó. Falla sin mover
# tráfico si el tag del canary no apunta a esa revisión (o no existe), y falla
# después de mover tráfico si el servicio no termina sirviendo el 100% a ella.
#
# Uso: promote_canary_revision.sh <servicio> <region> <tag> <revision>
set -euo pipefail

if [ "$#" -ne 4 ] || [ -z "$1" ] || [ -z "$2" ] || [ -z "$3" ] || [ -z "$4" ]; then
  echo "uso: $0 <servicio> <region> <tag> <revision>" >&2
  exit 64
fi

SERVICE="$1"
REGION="$2"
TAG="$3"
EXPECTED="$4"

describe() {
  gcloud run services describe "$SERVICE" \
    --region="$REGION" --platform=managed --format=json
}

# Lee el JSON del servicio por stdin. Con modo `tag` imprime la revisión que
# lleva el tag; con modo `percent` imprime el porcentaje total que sirve la
# revisión pedida. Sale distinto de 0 si el JSON no se puede leer.
leer() {
  MODO="$1" CLAVE="$2" python3 -c '
import json, os, sys
traffic = json.load(sys.stdin).get("status", {}).get("traffic", [])
modo, clave = os.environ["MODO"], os.environ["CLAVE"]
if modo == "tag":
    print(next((t.get("revisionName", "") for t in traffic if t.get("tag") == clave), ""))
else:
    print(sum(int(t.get("percent") or 0) for t in traffic if t.get("revisionName") == clave))
'
}

if ! ANTES="$(describe)"; then
  echo "promote: $SERVICE: describe falló — NO se promueve" >&2
  exit 1
fi
if ! TAGGED="$(printf '%s' "$ANTES" | leer tag "$TAG")"; then
  echo "promote: $SERVICE: no se pudo leer el tráfico del servicio — NO se promueve" >&2
  exit 1
fi
if [ "$TAGGED" != "$EXPECTED" ]; then
  echo "promote: $SERVICE: el tag $TAG apunta a '${TAGGED}', no a la revisión creada y verificada $EXPECTED — NO se promueve" >&2
  exit 1
fi

gcloud run services update-traffic "$SERVICE" \
  --region="$REGION" --platform=managed \
  --to-revisions="$EXPECTED=100"

if ! DESPUES="$(describe)"; then
  echo "promote: $SERVICE: describe tras promover falló; no se pudo comprobar que sirve $EXPECTED" >&2
  exit 1
fi
PERCENT="$(printf '%s' "$DESPUES" | leer percent "$EXPECTED")"
if [ "$PERCENT" != "100" ]; then
  echo "promote: $SERVICE sirve ${PERCENT}% a $EXPECTED y debía servir 100%" >&2
  exit 1
fi
echo "promote: $SERVICE sirve 100% $EXPECTED (tag $TAG)"
