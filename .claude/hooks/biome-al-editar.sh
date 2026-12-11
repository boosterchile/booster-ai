#!/usr/bin/env bash
# ADR-098. PostToolUse (Edit|Write|MultiEdit): Biome sobre el archivo recién
# editado. Con errores sale con 2 y Claude Code se los entrega a la sesión
# para que los corrija en el mismo turno.
set -uo pipefail

f=$(jq -r '.tool_input.file_path // empty')
[[ -n "$f" && -f "$f" ]] || exit 0
case "$f" in
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.json) ;;
  *) exit 0 ;;
esac

raiz=$(git -C "$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$raiz" || exit 0

if ! salida=$(pnpm exec biome check --write --no-errors-on-unmatched "$f" 2>&1); then
  printf 'Biome encontró errores en %s:\n%s\n' "$f" "$(tail -n 40 <<<"$salida")" >&2
  exit 2
fi
exit 0
