#!/usr/bin/env bash
# =============================================================================
# Booster AI — Retrospectiva del método de combustible (solo lectura)
# =============================================================================
# Abre el túnel IAP al bastion con ADC (igual que agent-query.sh), lee la URL
# de la base desde Secret Manager a una variable de entorno (nunca se imprime)
# y corre apps/api/scripts/retrospectiva-combustible.ts contra producción.
#
# Solo lectura: el script TS abre la conexión con
# default_transaction_read_only=on y no escribe nada.
#
# Uso:
#   scripts/db/retrospectiva-combustible.sh > retrospectiva.json
#   scripts/db/retrospectiva-combustible.sh --ventanas 3 --sin-simulacion
#   scripts/db/retrospectiva-combustible.sh --patentes   # letra → patente, por stderr
#   scripts/db/retrospectiva-combustible.sh --sin-recuperacion-tardia   # el método anterior a la Entrega 3
#   scripts/db/retrospectiva-combustible.sh --ciclos-desde-el-tope   # el método anterior a .specs/calibracion-combustible-dos-medidas
#
# Env vars (opcionales):
#   PROJECT_ID        (default: booster-ai-494222)
#   ZONE              (default: southamerica-west1-a)
#   BASTION_NAME      (default: db-bastion)
#   LOCAL_PORT        (default: 5441 — distinto a connect.sh 5433 y agent-query.sh 5436)
#   TUNNEL_TIMEOUT_S  (default: 30)
#
# La corrida completa (8 ventanas con simulación) tarda varios minutos.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-booster-ai-494222}"
ZONE="${ZONE:-southamerica-west1-a}"
BASTION_NAME="${BASTION_NAME:-db-bastion}"
LOCAL_PORT="${LOCAL_PORT:-5441}"
TUNNEL_TIMEOUT_S="${TUNNEL_TIMEOUT_S:-30}"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

for bin in gcloud python3 curl; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "✗ $bin no instalado." >&2
    exit 1
  fi
done

if lsof -iTCP:"$LOCAL_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "✗ Puerto $LOCAL_PORT ya está LISTEN. Usa otro: LOCAL_PORT=5442 $0" >&2
  exit 1
fi

TOKEN_FILE=$(mktemp -t gcloud-adc-token.XXXXXX)
chmod 600 "$TOKEN_FILE"
TUNNEL_PID=""
cleanup() {
  if [[ -n "$TUNNEL_PID" ]] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill "$TUNNEL_PID" 2>/dev/null || true
    wait "$TUNNEL_PID" 2>/dev/null || true
  fi
  rm -f "$TOKEN_FILE"
}
trap cleanup EXIT INT TERM

if ! gcloud auth application-default print-access-token >"$TOKEN_FILE" 2>/dev/null; then
  echo "✗ No hay credenciales ADC válidas. Corre: gcloud auth application-default login" >&2
  exit 1
fi

gcloud --access-token-file="$TOKEN_FILE" compute start-iap-tunnel "$BASTION_NAME" 5432 \
  --local-host-port="127.0.0.1:${LOCAL_PORT}" \
  --zone="$ZONE" \
  --project="$PROJECT_ID" \
  >/dev/null 2>&1 &
TUNNEL_PID=$!

echo "→ levantando IAP tunnel a $BASTION_NAME:5432 (local $LOCAL_PORT)…" >&2
TUNNEL_READY=0
for _ in $(seq 1 "$TUNNEL_TIMEOUT_S"); do
  if (echo > /dev/tcp/127.0.0.1/"$LOCAL_PORT") 2>/dev/null; then
    TUNNEL_READY=1
    break
  fi
  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    echo "✗ el túnel murió antes de quedar listo." >&2
    exit 1
  fi
  sleep 1
done
if [[ "$TUNNEL_READY" -eq 0 ]]; then
  echo "✗ el túnel no quedó escuchando tras ${TUNNEL_TIMEOUT_S}s." >&2
  exit 1
fi
# El puerto abre un instante antes de que el túnel acepte tráfico.
sleep 3

# La URL de la base va de Secret Manager a una variable de entorno, con el
# host cambiado al túnel. No se escribe en disco ni en la salida.
SECRET_URL="https://secretmanager.googleapis.com/v1/projects/${PROJECT_ID}/secrets/database-url/versions/latest:access"
DATABASE_URL=$(
  curl -sS -H "Authorization: Bearer $(<"$TOKEN_FILE")" "$SECRET_URL" | LOCAL_PORT="$LOCAL_PORT" python3 -c "
import base64, json, os, sys, urllib.parse as u
p = u.urlparse(base64.b64decode(json.load(sys.stdin)['payload']['data']).decode().strip())
clave = u.quote(u.unquote(p.password), safe='')
print(u.urlunparse(p._replace(netloc=f\"{p.username}:{clave}@127.0.0.1:{os.environ['LOCAL_PORT']}\", query='sslmode=disable')))"
)
export DATABASE_URL

cd "$REPO_ROOT/apps/api"
node_modules/.bin/tsx scripts/retrospectiva-combustible.ts "$@"
