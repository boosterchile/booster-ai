# ADR-099 — Reglas de bloqueo de Claude Code versionadas y reglas por área en `.claude/rules/`

**Estado**: Vigente
**Fecha**: 2026-12-11
**Decider**: Felipe Vicencio (Product Owner)
**Supersede parcialmente a**: [ADR-098](./098-hooks-claude-code-biome-y-typecheck.md) (la decisión 1 en lo que dice «con dos hooks y nada más», porque `.claude/settings.json` suma un bloque `permissions.deny`; y la frase de sus Consecuencias según la cual los permisos de `settings.local.json` tienen precedencia: un `allow` local no levanta un `deny`). Los dos hooks de ADR-098 y las decisiones 2, 3 y 4 de [ADR-078](./078-retiro-config-plugins-hooks-claude-code.md) siguen vigentes: el repo no activa plugins ni marketplaces.
**Related**: [ADR-076](./076-gobernanza-operador-unico.md), [ADR-083](./083-staging-gemelo-y-extraccion-con-shadow.md), `CLAUDE.md` §3, §5 y «Qué se impone solo»

---

## Contexto

La lista «Nunca» de `CLAUDE.md` §5 (push a `main`, force-push, `--admin`, saltar checks, `terraform apply`, deploy a prod, secretos, escribir en la base de prod) solo se imponía con reglas `deny` en el `settings.local.json` del Mac del operador (17 reglas, decisión D5 de `.specs/hito-2-corfo-mes-8/decisiones.md`). Ese archivo no viaja con el repo: las sesiones de Claude Code en la nube y en otros equipos solo tienen el texto de `CLAUDE.md`, que Claude Code trata como guía y no como configuración impuesta.

La guía oficial de Claude Code (Best practices, «Enforce the rules that can't have exceptions»; Configure permissions) dice que lo que no admite excepciones va en reglas `deny` o hooks, y que una regla `deny` vale en cualquier nivel y ningún `allow` la levanta. La misma guía recomienda mover a `.claude/rules/` con `paths` las reglas que solo importan en una parte del repo, para que se carguen al tocar esos archivos.

## Decisión

1. `.claude/settings.json` suma `permissions.deny` con estas familias de reglas:
   - `git push` a `main` (`main`, `:main`, `:refs/heads/main`), con `--force`, `-f` o refspec `+`, también cuando la opción va justo después de `push`.
   - `--no-verify` en cualquier comando `git`, `git commit -n` y `git -c core.hooksPath…`.
   - `--admin` en cualquier comando `gh`.
   - `terraform apply` y `terraform destroy`, con o sin `-chdir`, en cualquier entorno: prod y staging comparten el módulo raíz y solo los separa el `init` (ADR-083), así que una regla de texto no puede distinguirlos. Los corre el PO. También `terraform import`, `state rm`, `state mv` y `state push`.
   - `gcloud run deploy`, `gcloud run services update` (incluye `update-traffic` y cualquier cambio de `REAPER_DESTRUCTIVE`, que vive en el servicio api), `gcloud run services replace`, `gcloud builds submit` con `cloudbuild.production` (el camino que usan `release.yml` y `release-on-request.yml`) y `gcloud builds triggers run`.
   - `gcloud secrets versions access`, `gcloud secrets create` y `gcloud secrets versions add`.
   - `scripts/db/agent-query.sh` con `-y`, con o sin `./`.
   - Lectura y edición de `.env` y `.env.*` bajo la carpeta donde arrancó la sesión, salvo los `*.example`.
2. Las reglas por área viven en `.claude/rules/`, con `paths`: `datos.md` (Drizzle, Postgres, BigQuery, migraciones; cubre `db`, `drizzle`, `services`, `routes`, `jobs` e integración del api, y los servicios que consultan Postgres o BigQuery) e `infraestructura.md` (Terraform). `CLAUDE.md` §3 las nombra en una línea.
3. La preparación de la solicitud de release es la skill `.claude/skills/solicitud-release/SKILL.md`, con `disable-model-invocation: true`: solo corre cuando el PO escribe `/solicitud-release`. Sigue lo que hoy exige `release-on-request.yml` (#1318): la solicitud no vence con un merge posterior y el gate espera el E2E de staging sobre el mismo commit.
4. El nivel «código» de `CLAUDE.md` §6 exige una revisión independiente (`/code-review` o un subagente que no escribió el cambio) contra la spec, con cada hallazgo corregido o respondido en el PR.
5. `.worktreeinclude` lista `apps/web/.env`, para que los worktrees que crea `claude -w` lo traigan. `AGENTS.md` queda como índice de comandos y entorno: sale lo que ya dice `CLAUDE.md` y la descripción del stack que se ve en los `package.json`, y entra cómo correr un solo archivo de test.
6. **Consumidor**: Claude Code, que bloquea la llamada antes de ejecutarla y le devuelve el rechazo a la sesión, carga las reglas por área al tocar esos archivos y ofrece la skill en el menú `/`.
7. **Criterio de retiro o ajuste**: una regla se quita o se corrige por PR con el visto del PO si bloquea un trabajo legítimo que `CLAUDE.md` permite; las familias se revisan si cambia la lista «Nunca».

## Consecuencias

**Positivas.** La lista «Nunca» se impone en toda sesión que abra el repo, también en la nube, sin depender de que el modelo la recuerde. Un `allow` de `settings.local.json` no puede levantarla. Las reglas de datos e infraestructura dejan de cargarse en sesiones que no tocan esas áreas.

**Negativas / riesgos.**
- Las reglas comparan el texto del comando, no el programa. No detienen variantes como `git -C . push origin main`, `/usr/bin/git push …`, `sh -c '…'` o un script que haga lo mismo. Tampoco pueden detener una asignación de variable al inicio (`REAPER_DESTRUCTIVE=true comando`), porque Claude Code la ignora al comparar reglas `deny`. Tampoco detienen `HUSKY=0 git commit …`, por la misma razón. Para esos casos sigue valiendo el texto de `CLAUDE.md`; si hace falta más, el siguiente paso es un hook `PreToolUse`, por ADR.
- Quedan fuera, para no pasar de unas 40 reglas: `terraform taint` y `force-unlock`, y `gcloud secrets delete`, `update` y `versions destroy` o `disable`. Los cubre el «Nunca» de `CLAUDE.md`.
- La regla de `.env` no protege archivos fuera de la carpeta de la sesión, por ejemplo en un worktree hermano. Por eso `CLAUDE.md` §1 pide abrir Claude Code dentro del worktree.
- `terraform apply` en staging también queda bloqueado para Claude Code, igual que ya lo estaba en el Mac del operador.
- Una regla de ruta solo se carga cuando Claude abre un archivo que coincide. Si escribe código de esas áreas en un archivo nuevo fuera de las rutas, debe leerla por indicación de `CLAUDE.md` §3.

## Verificación

- `.claude/settings.json` valida contra el esquema publicado en `https://json.schemastore.org/claude-code-settings.json` (0 errores; una regla inválida de control sí da error).
- La skill y `.worktreeinclude` siguen el formato de la guía oficial (Skills, Worktrees); no se probaron en una sesión real.
- Pendiente, en una sesión real del operador: `/permissions` debe listar las reglas `deny` con su origen en `.claude/settings.json`, y un intento de `git push origin main` debe ser rechazado por Claude Code antes de ejecutarse.
