#!/usr/bin/env bash
# Smoke de salud del API después de un deploy.
#
# Pide <url>/health hasta 3 veces y pasa solo si responde 2xx con el JSON del
# API: `status` "ok" y `service` "booster-ai-api". Un 200 con otro cuerpo no
# sirve: la web devuelve su index.html con 200 en cualquier ruta.
#
# Uso:
#   smoke_api_health.sh --cloudbuild <pipeline.yaml> [--solo-url]
#       El host sale de la sustitución _PUBLIC_API_HOST del pipeline, declarada
#       una sola vez. --solo-url imprime la URL y termina sin pedir nada.
#   smoke_api_health.sh --url <https://host>
#
# SMOKE_ESPERA_SEGUNDOS: espera entre intentos (30 por defecto).
#
# Salida: 0 sano · 1 no respondió sano en 3 intentos · 2 uso o pipeline inválido.
set -euo pipefail

SERVICIO='booster-ai-api'
INTENTOS=3
espera="${SMOKE_ESPERA_SEGUNDOS:-30}"

uso() {
  echo "uso: smoke_api_health.sh --cloudbuild <pipeline.yaml> [--solo-url] | --url <https://host>" >&2
  exit 2
}

url=''
solo_url=0
case "${1-}" in
  --url)
    url="${2-}"
    [ -n "${url}" ] || uso
    ;;
  --cloudbuild)
    pipeline="${2-}"
    [ -n "${pipeline}" ] && [ -f "${pipeline}" ] || uso
    case "${3-}" in
      '') ;;
      --solo-url) solo_url=1 ;;
      *) uso ;;
    esac
    hosts="$(awk '$1 == "_PUBLIC_API_HOST:" { print $2 }' "${pipeline}")"
    if [ -z "${hosts}" ] || [ "$(printf '%s\n' "${hosts}" | wc -l | tr -d ' ')" != 1 ]; then
      echo "smoke: ${pipeline} debe declarar _PUBLIC_API_HOST exactamente una vez" >&2
      exit 2
    fi
    if [[ ! "${hosts}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
      echo "smoke: _PUBLIC_API_HOST='${hosts}' no es un nombre de host" >&2
      exit 2
    fi
    url="https://${hosts}"
    ;;
  *)
    uso
    ;;
esac

if [ "${solo_url}" = 1 ]; then
  echo "${url}"
  exit 0
fi

for intento in $(seq 1 "${INTENTOS}"); do
  cuerpo=''
  if cuerpo="$(curl -fsS --max-time 20 "${url}/health")" \
    && jq -e --arg servicio "${SERVICIO}" '.status == "ok" and .service == $servicio' <<<"${cuerpo}" >/dev/null 2>&1; then
    echo "✓ API sano en ${url}/health"
    exit 0
  fi
  # El error de curl ya salió por stderr; del cuerpo, solo el comienzo.
  echo "Intento ${intento} de ${INTENTOS}: ${url}/health no respondió como el API sano. Recibido: '${cuerpo:0:200}'" >&2
  [ "${intento}" = "${INTENTOS}" ] || sleep "${espera}"
done
echo "::error::El API no respondió sano en ${url}/health tras ${INTENTOS} intentos"
exit 1
