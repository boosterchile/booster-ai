# ADR-099 — Reglas de bloqueo de Claude Code versionadas y reglas por área en `.claude/rules/`

**Estado**: Vigente
**Fecha**: 2026-12-11
**Decider**: Felipe Vicencio (Product Owner)
**Supersede parcialmente a**: [ADR-098](./098-hooks-claude-code-biome-y-typecheck.md) (solo la decisión 1 en lo que dice «con dos hooks y nada más»: `.claude/settings.json` suma un bloque `permissions.deny`). Los dos hooks de ADR-098 y las decisiones 2, 3 y 4 de [ADR-078](./078-retiro-config-plugins-hooks-claude-code.md) siguen vigentes: el repo no activa plugins ni marketplaces.
**Related**: [ADR-076](./076-gobernanza-operador-unico.md), [ADR-083](./083-staging-gemelo-y-extraccion-con-shadow.md), `CLAUDE.md` §3, §5 y «Qué se impone solo»

---

## Contexto

La lista «Nunca» de `CLAUDE.md` §5 (push a `main`, force-push, `--admin`, saltar checks, `terraform apply`, deploy a prod, secretos, escribir en la base de prod) solo se imponía con reglas `deny` en el `settings.local.json` del Mac del operador (17 reglas, decisión D5 de `.specs/hito-2-corfo-mes-8/decisiones.md`). Ese archivo no viaja con el repo: las sesiones de Claude Code en la nube y en otros equipos solo tienen el texto de `CLAUDE.md`, que Claude Code trata como guía y no como configuración impuesta.

La guía oficial de Claude Code (Best practices, «Enforce the rules that can't have exceptions»; Configure permissions) dice que lo que no admite excepciones va en reglas `deny` o hooks, y que una regla `deny` vale en cualquier nivel y ningún `allow` la levanta. La misma guía recomienda mover a `.claude/rules/` con `paths` las reglas que solo importan en una parte del repo, para que se carguen al tocar esos archivos.

## Decisión

1. `.claude/settings.json` suma `permissions.deny` con estas familias de reglas:
   - `git push` a `main` (`main`, `:main`, `:refs/heads/main`), con `--force`, `-f` o refspec `+`.
   - `--no-verify` en cualquier comando `git` y `git commit -n`.
   - `--admin` en cualquier comando `gh`.
   - `terraform apply` y `terraform destroy`, con o sin `-chdir`, en cualquier entorno: prod y staging comparten el módulo raíz y solo los separa el `init` (ADR-083), así que una regla de texto no puede distinguirlos. Los corre el PO.
   - `gcloud run deploy`, `gcloud run services update` (incluye `update-traffic`), `gcloud run services replace` y `gcloud run jobs update` con `REAPER_DESTRUCTIVE=true`.
   - `gcloud secrets versions access`, `gcloud secrets create` y `gcloud secrets versions add`.
   - `scripts/db/agent-query.sh` con `-y`, con o sin `./`.
   - Lectura y edición de `.env` y `.env.*` en cualquier carpeta, salvo los `*.example`.
2. Las reglas por área viven en `.claude/rules/`, con `paths`: `datos.md` (Drizzle, Postgres, BigQuery, migraciones) e `infraestructura.md` (Terraform). `CLAUDE.md` §3 las nombra en una línea.
3. **Consumidor**: Claude Code, que bloquea la llamada antes de ejecutarla y le devuelve el rechazo a la sesión.
4. **Criterio de retiro o ajuste**: una regla se quita o se corrige por PR con el visto del PO si bloquea un trabajo legítimo que `CLAUDE.md` permite; las familias se revisan si cambia la lista «Nunca».

## Consecuencias

**Positivas.** La lista «Nunca» se impone en toda sesión que abra el repo, también en la nube, sin depender de que el modelo la recuerde. Un `allow` de `settings.local.json` no puede levantarla. Las reglas de datos e infraestructura dejan de cargarse en sesiones que no tocan esas áreas.

**Negativas / riesgos.**
- Las reglas comparan el texto del comando, no el programa. No detienen variantes como `git -C . push origin main`, `/usr/bin/git push …`, `sh -c '…'` o un script que haga lo mismo. Tampoco pueden detener una asignación de variable al inicio (`REAPER_DESTRUCTIVE=true comando`), porque Claude Code la ignora al comparar reglas `deny`. Para esos casos sigue valiendo el texto de `CLAUDE.md`; si hace falta más, el siguiente paso es un hook `PreToolUse`, por ADR.
- `terraform apply` en staging también queda bloqueado para Claude Code, igual que ya lo estaba en el Mac del operador.
- Una regla de ruta solo se carga cuando Claude abre un archivo que coincide. Si escribe código de esas áreas en un archivo nuevo fuera de las rutas, debe leerla por indicación de `CLAUDE.md` §3.

## Verificación

- `.claude/settings.json` valida contra el esquema publicado en `https://json.schemastore.org/claude-code-settings.json` (0 errores; una regla inválida de control sí da error).
- Pendiente, en una sesión real del operador: `/permissions` debe listar las reglas `deny` con su origen en `.claude/settings.json`, y un intento de `git push origin main` debe ser rechazado por Claude Code antes de ejecutarse.
