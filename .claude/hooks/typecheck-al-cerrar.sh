#!/usr/bin/env bash
# ADR-098. Stop: typecheck de los paquetes tocados respecto de origin/main y
# de sus dependientes. Con errores sale con 2 y la sesión sigue trabajando en
# vez de declarar terminado. Si ya está continuando por este mismo hook
# (stop_hook_active), la deja cerrar para no quedar en un ciclo.
set -uo pipefail

entrada=$(cat)
[[ "$(jq -r '.stop_hook_active // false' <<<"$entrada")" == "true" ]] && exit 0

raiz=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$raiz" || exit 0
git rev-parse --verify --quiet origin/main >/dev/null || exit 0

cambios=$(
  {
    git diff --name-only origin/main...HEAD
    git diff --name-only HEAD
    git ls-files --others --exclude-standard
  } 2>/dev/null
)
grep -qE '\.(ts|tsx)$' <<<"$cambios" || exit 0

if ! salida=$(pnpm turbo run typecheck --filter='...[origin/main]' --output-logs=errors-only 2>&1); then
  printf 'El typecheck falla en los paquetes tocados. Corrígelo antes de declarar terminado:\n%s\n' \
    "$(tail -n 60 <<<"$salida")" >&2
  exit 2
fi
exit 0
