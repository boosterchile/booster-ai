# Release request — frente 7 del rediseño, segunda solicitud

**Fecha**: 2026-12-01 · America/Santiago  
**Motivo**: la primera solicitud (`2026-12-01-frente7-flota-diaria.md`, run 46656205086) venció sin desplegar. El PO la aprobó, pero `main` había avanzado de `ab069c88` a `1f84ac9e` (#1196, solo `docs/handoff/CURRENT.md`) y el paso «Verificar que el commit sigue siendo la punta de main» detuvo el deploy.  
**Pedido**: del PO — el mismo goal del 2026-12-01 sobre el frente 7.

## Qué entra

Lo mismo que describe `2026-12-01-frente7-flota-diaria.md`, sin cambios de código desde entonces: #1191, #1193 y #1194 (frente 7) y #1192 (Mis cargas con «qué pasa ahora»), desde el último release (`f58ba827`, run 46645106730) hasta la punta de `main` al fusionar esta solicitud. Lo único nuevo en `main` es documentación (#1196, #1197).

Sin migraciones ni Terraform: `git diff --stat f58ba827..origin/main -- apps/api/drizzle infrastructure` no devuelve nada.

Qué no cambia y qué mirar tras el deploy: ver la primera solicitud.

## Para que no venza otra vez

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
