# Release request — prueba del pipeline endurecido tras el apply

**Fecha**: 2026-12-14 · America/Santiago
**Pedido**: el PO, el 2026-12-14, tras aplicar el despliegue endurecido y MFA en staging y prod («Puedes ejecutar tu lo que falta, no quiero dejar acciones pendientes»). Lo que falta del runbook `docs/runbooks/despliegue-endurecido.md` (§8 y §9) necesita un release a prod con los permisos nuevos del deployer.

## Qué entra

Desde el último release (`bd835267`, Release on request 49147513424, 2026-12-13 16:40, solicitud #1331) hasta la punta de `main` al fusionar esta solicitud:

- **Sin cambios de aplicación.** `git diff --stat bd835267..origin/main -- apps packages` no devuelve nada: los 8 servicios se vuelven a desplegar con el mismo código.
- Terraform ya aplicado por el PO el 2026-12-14 en staging y prod: #1316 (alerta de uptime con 2+ regiones), #1332 y #1334 (contraseña vieja de Postgres). El plan de prod quedó sin cambios tras #1334.
- Documentación y reglas de Claude: #1324, #1333, #1335 y esta solicitud.

**Sin migraciones ni variables nuevas.**

## Qué mirar tras el deploy

- «Authenticate» pasa con el WIF nuevo (provider que exige `refs/heads/main` y deployer por Environment), y «Trigger Cloud Build» sube la fuente sin `storage.buckets.list` (runbook §9, paso 4).
- En el log de Cloud Build, paso `deploy-api`: `promote: booster-ai-api sirve 100% <revisión> (tag canary-signup-<sha>)`.
- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200; ningún ERROR nuevo, en especial ningún `password authentication failed`.

## Sin comprobar antes del release

- Que `run.developer` alcance para todo el pipeline contra GCP real (antes era `run.admin`). Si falla, el error queda en el paso del deploy y prod sigue en `bd835267`.

## Si hay que deshacer

No hay código nuevo: prod sigue sirviendo lo mismo. Si el pipeline falla por permisos, se corrige el rol en Terraform; no hay nada que revertir en los servicios.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
