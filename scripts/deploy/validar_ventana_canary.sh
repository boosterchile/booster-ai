#!/usr/bin/env bash
# Valida _CANARY_WINDOW_SECONDS antes de que deploy-canary toque el api
# (.specs/costos-diciembre, ADR-099). Si fallara más tarde, en canary-sleep, el
# 1 % ya estaría enrutado al tag.
#
#   1800  la ventana de prod (ADR-052): 30 min observando el canary al 1 %.
#         Vale en cualquier proyecto.
#   0     sin ventana (staging): la sonda manda su plan de una vez y
#         canary-verify aplica el mismo gate antes de promover. Nunca en prod.
#
# Ningún otro valor. El ID de prod va escrito aquí y no en
# cloudbuild.production.yaml: release-staging.yml reescribe ese ID por el de
# staging en su copia del pipeline, y en el YAML la comparación quedaría
# contra el proyecto de staging. Sin proyecto, se trata como prod.
#
# Uso: validar_ventana_canary.sh <ventana> <proyecto>
set -euo pipefail

PROYECTO_PROD='booster-ai-494222'
ventana="${1-}"
proyecto="${2-}"

case "${ventana}" in
  1800)
    exit 0
    ;;
  0)
    if [ -z "${proyecto}" ] || [ "${proyecto}" = "${PROYECTO_PROD}" ]; then
      echo "deploy-canary: _CANARY_WINDOW_SECONDS=0 no se acepta en el proyecto de prod ('${proyecto}'): prod observa 1800 s" >&2
      exit 1
    fi
    exit 0
    ;;
  *)
    echo "deploy-canary: _CANARY_WINDOW_SECONDS='${ventana}' no es 1800 (prod) ni 0 (sin ventana, fuera de prod)" >&2
    exit 1
    ;;
esac
