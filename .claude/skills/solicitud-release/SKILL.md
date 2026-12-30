---
name: solicitud-release
description: Prepara la solicitud de release a producción de booster-ai, un archivo en .github/release-requests/ que dispara release-on-request.yml. Solo cuando el PO la pide.
argument-hint: "[qué PRs o qué cambio entra]"
disable-model-invocation: true
---

# Solicitud de release a producción

Pedido del PO: $ARGUMENTS

1. `git fetch origin`. Lo que hay en prod es el `head_sha` del último run exitoso de `release.yml` o de `release-on-request.yml` cuyo job «Deploy to production» terminó en success (el workflow lo busca igual, en el paso «Verificar que el commit no devuelve prod atrás»). Muestra el run y su hora.
2. Qué entra: `git log --oneline <prod>..origin/main`. Una línea por PR con número, commit, qué cambia para el usuario y su spec. La documentación va junta en una línea.
3. Riesgo: `git diff --stat <prod>..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts`. Si hay Terraform, migraciones o variables nuevas, detente y dilo: el orden lo decide el PO y el `terraform apply` lo corre él.
4. Escribe `.github/release-requests/AAAA-MM-DD-<slug>.md` con el formato de las anteriores: título, Fecha, Pedido (cita textual del PO), Qué entra, Qué mirar tras el deploy, Sin comprobar antes del release, Si hay que deshacer y Gate. No agregues «Para que no venza»: desde #1318 un merge posterior en `main` no anula la solicitud.
5. Abre el PR `chore(release): solicitud de release de <qué>`. Fusiónalo solo cuando el PO lo pida. Justo antes, repite el paso 2: se despliega el commit del merge, con todo lo fusionado hasta ahí; si entró algo, súmalo al archivo.
6. Al fusionar, `release-on-request.yml` despliega el commit de la solicitud. Desde el retiro de staging (dic 2026, `docs/retiro-staging-2026-12.md`) ya no espera un E2E de staging: pide la aprobación de inmediato. La aprobación del Environment production es del PO (ADR-076).
7. Después del deploy, comprueba cada punto de «Qué mirar» y cierra con el bloque de la sección 11 de `CLAUDE.md`. Nivel prod solo con un dato real.
