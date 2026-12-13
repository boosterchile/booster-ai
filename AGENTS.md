# AGENTS.md — Índice para agentes de IA

El contrato del agente —alcance, verificación antes de usar, autonomía, niveles de terminado, merge y release, sesiones en paralelo y archivos protegidos— está en [`CLAUDE.md`](./CLAUDE.md) y vale para cualquier agente (Claude, Cursor, Copilot, Windsurf, Codex CLI). Este archivo trae los comandos y los datos del entorno.

Para agentes que no leen `CLAUDE.md`, lo mínimo: nunca push a `main`, force-push, `--admin`, saltar hooks o checks, `terraform apply`, deploy a prod ni leer o escribir secretos. Sin permiso explícito del PO no se tocan `CLAUDE.md`, `docs/adr/*.md`, los quality gates de `.github/workflows/` ni los `.tf` con IAM, Billing, service accounts, KMS o firewall. El agente fusiona con `gh pr merge --squash` y todos los checks en verde.

## Stack

Lo fija ADR-001 y se ve en los `package.json`; cambiarlo exige un ADR nuevo. Biome reemplaza a ESLint y Prettier: no agregues ninguno de los dos.

## Comandos

```bash
pnpm install                 # primero, en cada checkout o worktree nuevo
pnpm lint                    # Biome, lint:rls y lint:botones
pnpm lint:fix                # corrige lo que Biome puede corregir
pnpm typecheck
pnpm test                    # Vitest en todos los paquetes
pnpm --filter <paquete> exec vitest run <ruta/al/archivo.test.ts>   # un solo archivo, ruta relativa al paquete (los de test/integration/ van con --config vitest.integration.config.ts y Postgres arriba)
pnpm --filter @booster-ai/api test:integration:local   # integración contra Postgres en Docker (docker-compose.test.yml)
pnpm test:e2e                # Playwright
pnpm build
pnpm run ci                  # lint + typecheck + test + build (`pnpm ci` a secas falla en pnpm 10)
```

Conventional Commits; commitlint lo aplica en el hook `commit-msg`.

## Cursor Cloud specific instructions

El entorno de Cloud Agent ya trae Node.js 24.21.0 (`/usr/local/lib/nodejs/bin`, por delante de `/exec-daemon/node`), pnpm 10.34.4, Postgres 16, Redis 7 y Java 21. No existe `docker-compose.dev.yml` en el repo: no hace falta Docker para el loop local.

- `start` levanta Postgres, Redis, el Auth emulator (`127.0.0.1:9099`), el API (`:8080`) y la PWA (`:5173`). No hay systemd: `policy-rc.d` bloquea `service`.
- El API no carga dotenv. Las variables locales están en `~/.booster-local.env` y se exportan desde `~/.bashrc`. `OBSERVABILITY_DASHBOARD_ACTIVATED=false` evita exigir `BILLING_EXPORT_TABLE`. Con `FIREBASE_AUTH_EMULATOR_HOST` no hace falta un service account de GCP.
- La PWA lee `apps/web/.env` (gitignored). El arranque lo crea desde `.env.example` y activa `VITE_USE_AUTH_EMULATOR=true`.
- Comprobar el flujo: `GET /health`, `GET /ready` y `POST /api/v1/signup-request` (`email`, `nombreCompleto`). En la UI, `http://127.0.0.1:5173/solicitar-acceso` persiste en `solicitudes_registro`.
- Logs: `/tmp/booster-api.log`, `/tmp/booster-web.log`, `/tmp/auth-emulator.log`.

## Contacto

- **Product Owner**: Felipe Vicencio — `dev@boosterchile.com`
- **Repo**: `github.com/boosterchile/booster-ai`
- **GCP Project**: `booster-ai-494222`
