# ADR-098 — Dos hooks de Claude Code versionados: Biome al editar y typecheck al cerrar

**Estado**: Vigente
**Fecha**: 2026-12-11
**Decider**: Felipe Vicencio (Product Owner)
**Supersede parcialmente a**: [ADR-078](./078-retiro-config-plugins-hooks-claude-code.md) (solo la decisión 1, en lo que toca a hooks: el repo vuelve a versionar `.claude/settings.json`, únicamente con los dos hooks de este ADR). Siguen vigentes las decisiones 2, 3 y 4: el repo no activa plugins ni marketplaces.
**Related**: [ADR-076](./076-gobernanza-operador-unico.md), `CLAUDE.md` §3 (Verificar antes de usar) y §6 (Terminado)

---

## Contexto

El CLAUDE.md reescrito el 2026-12-11 (#1317) exige verificar antes de usar y declarar terminado solo con evidencia, pero esas reglas siguen dependiendo de que el agente las recuerde. Los fixes del último mes muestran el costo: #1099 (tipo de columna supuesto), #1076 (guarda que solo fallaba en `dist/`), #1078 (campos de login que ya no existían). En las sesiones, los errores de lint y de tipos aparecen recién en el CI del PR, después de cerrar el turno, y cada vuelta cuesta otro push y otra corrida completa del CI.

ADR-078 §3 dejó la puerta abierta: un hook futuro entra por ADR, con su consumidor y su criterio de retiro.

## Decisión

1. El repo versiona `.claude/settings.json` con dos hooks y nada más:
   - **`PostToolUse` sobre `Edit|Write|MultiEdit`** → `.claude/hooks/biome-al-editar.sh`: corre `biome check --write` sobre el archivo editado (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.json`). Si quedan errores, sale con 2 y la sesión los recibe en el acto.
   - **`Stop`** → `.claude/hooks/typecheck-al-cerrar.sh`: si hay `.ts`/`.tsx` cambiados respecto de `origin/main`, corre `turbo run typecheck --filter='...[origin/main]'` (paquetes tocados y sus dependientes). Si falla, sale con 2 y la sesión sigue trabajando en vez de cerrar. Con `stop_hook_active` la deja cerrar, para no quedar en un ciclo.
2. **Consumidor**: la propia sesión de Claude Code, que recibe la salida y corrige en el mismo turno. No hay ledger ni archivo intermedio.
3. **Criterio de retiro**: se retiran por ADR si en 30 días no bloquearon ningún error real, o si el hook de `Stop` alarga los turnos sin reducir los rojos de lint y typecheck en CI.
4. Los hooks necesitan `jq` y `pnpm` en la máquina del operador. Sin `node_modules` instalados, `pnpm exec biome` falla y el hook lo informa.

## Consecuencias

**Positivas.** Los errores de formato, lint y tipos aparecen en la sesión, no en el CI del PR. La regla de §6 «terminado con evidencia» tiene un piso que no depende de la memoria del agente.

**Negativas / riesgos.** El primer typecheck de una sesión puede tardar minutos; la caché de Turborepo lo acorta después. El hook de `Stop` corre en cada cierre de turno con `.ts` cambiados, también cuando el agente solo hace una pregunta. Los permisos y cualquier otro ajuste siguen en `settings.local.json` del operador, que tiene precedencia sobre este archivo.

**Verificación.** Las ramas de los dos scripts se probaron con un `pnpm` simulado (archivo no TS, TS limpio, TS con error, typecheck verde, typecheck rojo, `stop_hook_active`, sin cambios TS). Falta verlos en una sesión real en el Mac del operador.
